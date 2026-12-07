package com.xfangmin.magicdownload.data

import android.content.Context
import android.os.Build
import android.os.Environment
import com.xfangmin.magicdownload.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

object PathSanitizer {
    private val ILLEGAL_CHARS = Regex("[<>:\"/\\\\|?*\\x00-\\x1f]")
    private val RESERVED_WIN = Regex("^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\\..*)?$", RegexOption.IGNORE_CASE)

    fun sanitizeFolderName(name: String?): String {
        var s = (name ?: "")
            .replace(ILLEGAL_CHARS, "_")
            .replace(Regex("\\s+"), " ")
            .trim()
            .trim('.', ' ')
        if (s.isEmpty() || s == "." || s == "..") return ""
        if (RESERVED_WIN.matches(s)) s = "_$s"
        if (s.length > 80) s = s.take(80).trimEnd('.', ' ')
        return s
    }

    fun sanitizeRelativeSubPath(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        return raw.split('/', '\\')
            .mapNotNull { seg ->
                val t = seg.trim()
                if (t == ".." || t == ".") null
                else sanitizeFolderName(t).takeIf { it.isNotEmpty() }
            }
            .take(2)
    }
}

class SettingsStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("magic_download_prefs", Context.MODE_PRIVATE)
    private val cookiesFile = File(context.filesDir, "cookies.txt")
    private val historyFile = File(context.filesDir, "history.json")

    fun loadSettings(): AppSettings {
        val raw = prefs.getString("settings_json", null)
        val json = runCatching { if (raw != null) JSONObject(raw) else JSONObject() }.getOrElse { JSONObject() }
        val cookies = if (cookiesFile.exists()) runCatching { cookiesFile.readText() }.getOrDefault("") else ""
        val cloudSyncUrl = if (json.has("cloudSyncUrl")) {
            json.optString("cloudSyncUrl", "").trim()
        } else {
            BuildConfig.DEFAULT_CLOUD_SYNC_URL.trim()
        }
        val cloudSyncToken = if (json.has("cloudSyncToken")) {
            json.optString("cloudSyncToken", "").trim()
        } else {
            BuildConfig.DEFAULT_CLOUD_SYNC_TOKEN.trim()
        }
        return AppSettings(
            theme = AppTheme.fromId(json.optString("theme", AppTheme.OBSIDIAN.id)),
            language = AppLanguage.fromCode(json.optString("language", AppLanguage.ZH_CN.code)),
            autoSubdir = json.optBoolean("autoSubdir", true),
            videoSubdir = PathSanitizer.sanitizeFolderName(json.optString("videoSubdir", "视频")).ifEmpty { "视频" },
            audioSubdir = PathSanitizer.sanitizeFolderName(json.optString("audioSubdir", "音频")).ifEmpty { "音频" },
            fileSubdir = PathSanitizer.sanitizeFolderName(json.optString("fileSubdir", "文件")).ifEmpty { "文件" },
            useAria2 = json.optBoolean("useAria2", true),
            proxyUrl = json.optString("proxyUrl", "").trim(),
            cookiesText = cookies,
            cloudSyncUrl = cloudSyncUrl,
            cloudSyncToken = cloudSyncToken,
            cloudAutoSync = json.optBoolean("cloudAutoSync", true),
            cloudLastVersion = json.optString("cloudLastVersion", "").trim(),
            cloudLastSyncAt = json.optLong("cloudLastSyncAt", 0L),
        )
    }

    fun saveSettings(settings: AppSettings) {
        val clean = settings.copy(
            videoSubdir = PathSanitizer.sanitizeFolderName(settings.videoSubdir).ifEmpty { "视频" },
            audioSubdir = PathSanitizer.sanitizeFolderName(settings.audioSubdir).ifEmpty { "音频" },
            fileSubdir = PathSanitizer.sanitizeFolderName(settings.fileSubdir).ifEmpty { "文件" },
            proxyUrl = settings.proxyUrl.trim(),
            cloudSyncUrl = settings.cloudSyncUrl.trim(),
            cloudSyncToken = settings.cloudSyncToken.trim(),
        )
        val obj = JSONObject().apply {
            put("theme", clean.theme.id)
            put("language", clean.language.code)
            put("autoSubdir", clean.autoSubdir)
            put("videoSubdir", clean.videoSubdir)
            put("audioSubdir", clean.audioSubdir)
            put("fileSubdir", clean.fileSubdir)
            put("useAria2", clean.useAria2)
            put("proxyUrl", clean.proxyUrl)
            put("cloudSyncUrl", clean.cloudSyncUrl)
            put("cloudSyncToken", clean.cloudSyncToken)
            put("cloudAutoSync", clean.cloudAutoSync)
            put("cloudLastVersion", clean.cloudLastVersion)
            put("cloudLastSyncAt", clean.cloudLastSyncAt)
        }
        prefs.edit().putString("settings_json", obj.toString()).apply()
        if (clean.cookiesText.isBlank()) {
            if (cookiesFile.exists()) runCatching { cookiesFile.delete() }
        } else {
            runCatching { cookiesFile.writeText(clean.cookiesText.trim() + "\n") }
        }
    }

    fun getCookiesFileOrNull(): File? = cookiesFile.takeIf { it.exists() && it.length() > 0L }

    fun resolvePublicBaseDownloadsDir(): File {
        val publicDl = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        return File(publicDl, "Magic Download")
    }

    fun isDirWritable(dir: File): Boolean = runCatching {
        if (!dir.exists()) dir.mkdirs()
        if (!dir.exists() || !dir.isDirectory) return@runCatching false
        val probe = File(dir, ".magic_probe_${android.os.Process.myPid()}")
        val created = probe.createNewFile()
        if (created) probe.delete()
        created
    }.getOrDefault(false)

    fun resolveBaseDownloadsDir(): File {
        val candidate = resolvePublicBaseDownloadsDir()
        if (isDirWritable(candidate)) return candidate
        val appExternal = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
        return File(appExternal, "Magic Download").apply { mkdirs() }
    }

    fun resolveRelativeSegments(settings: AppSettings, mediaType: MediaType, subFolder: String): List<String> {
        val parts = mutableListOf("Magic Download")
        if (settings.autoSubdir) {
            val cat = if (mediaType == MediaType.AUDIO) settings.audioSubdir else settings.videoSubdir
            parts.add(PathSanitizer.sanitizeFolderName(cat).ifEmpty { "视频" })
        }
        parts.addAll(PathSanitizer.sanitizeRelativeSubPath(subFolder))
        return parts
    }

    fun resolveTargetDir(settings: AppSettings, mediaType: MediaType, subFolder: String): File {
        var dir = resolveBaseDownloadsDir()
        val rel = resolveRelativeSegments(settings, mediaType, subFolder).drop(1)
        for (seg in rel) {
            dir = File(dir, seg)
        }
        runCatching { dir.mkdirs() }
        return dir
    }

    fun listExistingSubfolders(settings: AppSettings, mediaType: MediaType): List<String> {
        var dir = resolveBaseDownloadsDir()
        if (settings.autoSubdir) {
            val cat = if (mediaType == MediaType.AUDIO) settings.audioSubdir else settings.videoSubdir
            dir = File(dir, PathSanitizer.sanitizeFolderName(cat).ifEmpty { "视频" })
        }
        if (!dir.exists() || !dir.isDirectory) return emptyList()
        return (dir.listFiles() ?: emptyArray())
            .filter { it.isDirectory && !it.name.startsWith(".") }
            .map { it.name }
            .sorted()
    }

    fun loadHistory(): List<DownloadTask> {
        if (!historyFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(historyFile.readText())
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                val fp = o.optString("filePath", "")
                if (fp.isBlank()) return@mapNotNull null
                DownloadTask(
                    id = o.optString("id"),
                    url = o.optString("url"),
                    title = o.optString("title"),
                    uploader = o.optString("uploader"),
                    thumbnail = o.optString("thumbnail"),
                    quality = o.optString("quality"),
                    mediaType = if (o.optString("mediaType") == "AUDIO") MediaType.AUDIO else MediaType.VIDEO,
                    subFolder = o.optString("subFolder"),
                    status = TaskStatus.COMPLETED,
                    progress = 100f,
                    outputDir = o.optString("outputDir"),
                    filePath = fp,
                    fileName = o.optString("fileName"),
                    fileSize = o.optLong("fileSize", 0L),
                    createdAt = o.optLong("createdAt", System.currentTimeMillis()),
                )
            }
        }.getOrDefault(emptyList())
    }

    fun saveHistory(tasks: List<DownloadTask>) {
        val completed = tasks.filter { it.status == TaskStatus.COMPLETED && it.filePath.isNotBlank() }.take(200)
        val arr = JSONArray()
        for (t in completed) {
            arr.put(JSONObject().apply {
                put("id", t.id)
                put("url", t.url)
                put("title", t.title)
                put("uploader", t.uploader)
                put("thumbnail", t.thumbnail)
                put("quality", t.quality)
                put("mediaType", t.mediaType.name)
                put("subFolder", t.subFolder)
                put("outputDir", t.outputDir)
                put("filePath", t.filePath)
                put("fileName", t.fileName)
                put("fileSize", t.fileSize)
                put("createdAt", t.createdAt)
            })
        }
        runCatching { historyFile.writeText(arr.toString()) }
    }
}
