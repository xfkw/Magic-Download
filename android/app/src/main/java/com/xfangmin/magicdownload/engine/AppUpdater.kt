package com.xfangmin.magicdownload.engine

import android.content.Context
import android.os.Build
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL

data class ReleaseAsset(
    val name: String,
    val size: Long,
    val downloadUrl: String,
)

data class AppReleaseInfo(
    val currentVersion: String,
    val latestVersion: String,
    val hasUpdate: Boolean,
    val releaseUrl: String,
    val releaseNotes: String,
    val assetName: String,
    val assetSize: Long,
    val downloadUrl: String,
)

object AppUpdater {
    private const val REPO = "xfkw/Magic-Download"
    private const val API_LATEST = "https://api.github.com/repos/$REPO/releases/latest"
    private const val WEB_LATEST = "https://github.com/$REPO/releases/latest"
    private const val ATOM_RELEASES = "https://github.com/$REPO/releases.atom"
    private const val JSDELIVR_PKG = "https://cdn.jsdelivr.net/gh/$REPO@main/app/resources/app/package.json"
    private const val FASTLY_JSDELIVR_PKG = "https://fastly.jsdelivr.net/gh/$REPO@main/app/resources/app/package.json"
    const val RELEASES_PAGE = "https://github.com/$REPO/releases"
    private const val GH_PROXY_PREFIX = "https://gh-proxy.com/"
    private const val GH_FAST_PREFIX = "https://ghfast.top/"

    private val TAG_FROM_URL_REGEX = Regex("""/releases/tag/(v?[\d.]+)""", RegexOption.IGNORE_CASE)

    fun parseAtomLatestTag(xml: String): String? {
        val m = TAG_FROM_URL_REGEX.find(xml) ?: return null
        val raw = m.groupValues.getOrNull(1)?.trim().orEmpty()
        return if (raw.isNotEmpty()) normalizeTag(raw) else null
    }

    fun parsePackageJsonVersion(json: String): String? {
        return runCatching {
            val obj = JSONObject(json)
            val raw = obj.optString("displayVersion", "").ifBlank { obj.optString("version", "") }.trim()
            if (raw.isNotEmpty()) normalizeTag(raw) else null
        }.getOrNull()
    }

    fun compareVersions(a: String?, b: String?): Int {
        val segs: (String?) -> List<Int> = { raw ->
            raw.orEmpty()
                .trim()
                .removePrefix("v")
                .removePrefix("V")
                .split(Regex("""[^\d]+"""))
                .filter { it.isNotEmpty() }
                .map { it.toIntOrNull() ?: 0 }
        }
        val pa = segs(a)
        val pb = segs(b)
        val len = maxOf(pa.size, pb.size)
        for (i in 0 until len) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va > vb) return 1
            if (va < vb) return -1
        }
        return 0
    }

    fun isValidApkHeader(prefixBytes: ByteArray): Boolean {
        if (prefixBytes.size < 4) return false
        return prefixBytes[0] == 0x50.toByte() &&
            prefixBytes[1] == 0x4B.toByte() &&
            prefixBytes[2] == 0x03.toByte() &&
            prefixBytes[3] == 0x04.toByte()
    }

    fun pickBestApkAsset(assets: List<ReleaseAsset>, supportedAbis: Array<String>): ReleaseAsset? {
        val apks = assets.filter { it.name.endsWith(".apk", ignoreCase = true) && it.downloadUrl.isNotBlank() }
        if (apks.isEmpty()) return null
        val primary = supportedAbis.firstOrNull()?.lowercase().orEmpty()
        return when {
            primary.contains("x86_64") || primary == "x86" -> {
                apks.firstOrNull { it.name.contains("x86_64", ignoreCase = true) }
                    ?: apks.firstOrNull { it.name.contains("universal", ignoreCase = true) }
            }
            primary.contains("arm64") -> {
                apks.firstOrNull { it.name.contains("arm64", ignoreCase = true) }
                    ?: apks.firstOrNull { it.name.contains("universal", ignoreCase = true) }
            }
            primary.contains("armeabi-v7a") || primary.contains("armeabi") -> {
                apks.firstOrNull { it.name.contains("armeabi-v7a", ignoreCase = true) }
                    ?: apks.firstOrNull { it.name.contains("universal", ignoreCase = true) }
            }
            else -> apks.firstOrNull { it.name.contains("universal", ignoreCase = true) }
        } ?: apks.firstOrNull { it.name.contains("universal", ignoreCase = true) }
            ?: apks.firstOrNull()
    }

    private fun normalizeTag(raw: String): String {
        val t = raw.trim()
        return if (t.startsWith("v", ignoreCase = true)) "v${t.substring(1)}" else "v$t"
    }

    private fun synthesizeApkAsset(tag: String, supportedAbis: Array<String>): ReleaseAsset {
        val cleanTag = normalizeTag(tag)
        val primary = supportedAbis.firstOrNull()?.lowercase().orEmpty()
        val fileName = when {
            primary.contains("arm64") -> "Magic-Download-Android-$cleanTag-arm64.apk"
            else -> "Magic-Download-Android-$cleanTag-universal.apk"
        }
        return ReleaseAsset(
            name = fileName,
            size = 0L,
            downloadUrl = "https://github.com/$REPO/releases/download/$cleanTag/$fileName",
        )
    }

    fun checkLatestRelease(
        currentVersionRaw: String,
        effectiveProxy: String,
        supportedAbis: Array<String> = Build.SUPPORTED_ABIS,
    ): AppReleaseInfo {
        val currentNormalized = normalizeTag(currentVersionRaw)
        val proxies = buildList {
            YtDlpUpdater.parseJavaProxy(effectiveProxy)?.let { add(it) }
            add(Proxy.NO_PROXY)
        }

        var lastError = ""
        for (px in proxies) {
            try {
                val body = httpGetText(API_LATEST, px)
                val obj = JSONObject(body)
                val rawTag = obj.optString("tag_name", "").trim()
                if (rawTag.isEmpty()) continue
                val latestTag = normalizeTag(rawTag)
                val arr = obj.optJSONArray("assets")
                val assets = buildList {
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val item = arr.optJSONObject(i) ?: continue
                            add(
                                ReleaseAsset(
                                    name = item.optString("name", ""),
                                    size = item.optLong("size", 0L),
                                    downloadUrl = item.optString("browser_download_url", ""),
                                )
                            )
                        }
                    }
                }
                val best = pickBestApkAsset(assets, supportedAbis)
                return AppReleaseInfo(
                    currentVersion = currentNormalized,
                    latestVersion = latestTag,
                    hasUpdate = compareVersions(latestTag, currentNormalized) > 0,
                    releaseUrl = obj.optString("html_url", "").ifBlank { RELEASES_PAGE },
                    releaseNotes = obj.optString("body", "").take(300),
                    assetName = best?.name.orEmpty(),
                    assetSize = best?.size ?: 0L,
                    downloadUrl = best?.downloadUrl.orEmpty(),
                )
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Log.w("MagicDownload", "checkLatestRelease API failed: $lastError")
            }
        }

        // Fallback via /releases/latest GET redirect (bypasses GitHub REST API rate limits)
        val redirectCandidates = buildList {
            YtDlpUpdater.parseJavaProxy(effectiveProxy)?.let { add(WEB_LATEST to it) }
            add(WEB_LATEST to Proxy.NO_PROXY)
        }
        for ((urlStr, px) in redirectCandidates) {
            try {
                val finalUrl = resolveRedirectUrl(urlStr, px)
                val tagMatch = TAG_FROM_URL_REGEX.find(finalUrl)
                val rawTag = tagMatch?.groupValues?.getOrNull(1)?.trim().orEmpty()
                if (rawTag.isNotEmpty()) {
                    val latestTag = normalizeTag(rawTag)
                    val synth = synthesizeApkAsset(latestTag, supportedAbis)
                    return AppReleaseInfo(
                        currentVersion = currentNormalized,
                        latestVersion = latestTag,
                        hasUpdate = compareVersions(latestTag, currentNormalized) > 0,
                        releaseUrl = "https://github.com/$REPO/releases/tag/$latestTag",
                        releaseNotes = "",
                        assetName = synth.name,
                        assetSize = 0L,
                        downloadUrl = synth.downloadUrl,
                    )
                }
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Log.w("MagicDownload", "checkLatestRelease redirect failed: $lastError")
            }
        }

        // Fallback via releases.atom (no API rate limit)
        for (px in proxies) {
            try {
                val xml = httpGetText(ATOM_RELEASES, px)
                val latestTag = parseAtomLatestTag(xml)
                if (!latestTag.isNullOrEmpty()) {
                    val synth = synthesizeApkAsset(latestTag, supportedAbis)
                    return AppReleaseInfo(
                        currentVersion = currentNormalized,
                        latestVersion = latestTag,
                        hasUpdate = compareVersions(latestTag, currentNormalized) > 0,
                        releaseUrl = "https://github.com/$REPO/releases/tag/$latestTag",
                        releaseNotes = "",
                        assetName = synth.name,
                        assetSize = 0L,
                        downloadUrl = synth.downloadUrl,
                    )
                }
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Log.w("MagicDownload", "checkLatestRelease atom failed: $lastError")
            }
        }

        // Fallback via jsDelivr CDN (works in China without VPN and avoids GitHub API limits)
        val cdnCandidates = buildList {
            add(JSDELIVR_PKG to Proxy.NO_PROXY)
            add(FASTLY_JSDELIVR_PKG to Proxy.NO_PROXY)
            YtDlpUpdater.parseJavaProxy(effectiveProxy)?.let { add(JSDELIVR_PKG to it) }
        }
        for ((urlStr, px) in cdnCandidates) {
            try {
                val json = httpGetText(urlStr, px)
                val latestTag = parsePackageJsonVersion(json)
                if (!latestTag.isNullOrEmpty()) {
                    val synth = synthesizeApkAsset(latestTag, supportedAbis)
                    return AppReleaseInfo(
                        currentVersion = currentNormalized,
                        latestVersion = latestTag,
                        hasUpdate = compareVersions(latestTag, currentNormalized) > 0,
                        releaseUrl = "https://github.com/$REPO/releases/tag/$latestTag",
                        releaseNotes = "",
                        assetName = synth.name,
                        assetSize = 0L,
                        downloadUrl = synth.downloadUrl,
                    )
                }
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Log.w("MagicDownload", "checkLatestRelease jsDelivr failed: $lastError")
            }
        }

        throw IOException(lastError.ifBlank { "Unable to reach GitHub Releases" })
    }

    fun downloadApk(
        context: Context,
        info: AppReleaseInfo,
        effectiveProxy: String,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit,
    ): File {
        val rawUrl = info.downloadUrl.trim()
        if (rawUrl.isEmpty()) throw IOException("No downloadable APK asset for this release")

        val safeName = info.assetName
            .ifBlank { "Magic-Download-Android-${info.latestVersion}.apk" }
            .replace(Regex("""[^A-Za-z0-9._-]"""), "_")
            .let { if (it.endsWith(".apk", ignoreCase = true)) it else "$it.apk" }

        val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
        updatesDir.listFiles()?.forEach { old ->
            if (old.name != safeName) runCatching { old.delete() }
        }

        val finalFile = File(updatesDir, safeName)
        if (finalFile.exists() && finalFile.length() > 5_000_000L && (info.assetSize <= 0L || finalFile.length() == info.assetSize)) {
            val hdr = readHeader(finalFile)
            if (isValidApkHeader(hdr)) {
                onProgress(100, finalFile.length(), finalFile.length())
                return finalFile
            }
            runCatching { finalFile.delete() }
        }

        val candidates = mutableListOf<Pair<String, Proxy>>()
        YtDlpUpdater.parseJavaProxy(effectiveProxy)?.let { candidates.add(rawUrl to it) }
        candidates.add(rawUrl to Proxy.NO_PROXY)
        candidates.add("${GH_PROXY_PREFIX}$rawUrl" to Proxy.NO_PROXY)
        candidates.add("${GH_FAST_PREFIX}$rawUrl" to Proxy.NO_PROXY)

        val errors = mutableListOf<String>()
        for ((urlStr, proxy) in candidates) {
            val partFile = File(updatesDir, "$safeName.part")
            runCatching { partFile.delete() }
            try {
                downloadBinaryWithRedirects(urlStr, proxy, partFile, info.assetSize, onProgress)
                if (partFile.length() < 5_000_000L) {
                    throw IOException("Downloaded APK too small (${partFile.length()} bytes)")
                }
                if (!isValidApkHeader(readHeader(partFile))) {
                    throw IOException("Invalid APK ZIP signature")
                }
                if (finalFile.exists()) finalFile.delete()
                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }
                Log.i("MagicDownload", "App APK downloaded cleanly from $urlStr -> ${finalFile.absolutePath}")
                return finalFile
            } catch (t: Throwable) {
                val msg = "${urlStr.substringBefore("/https://").substringBefore("/releases/")}: ${t.message ?: t.javaClass.simpleName}"
                Log.w("MagicDownload", "APK download candidate failed: $msg")
                errors.add(msg)
                runCatching { partFile.delete() }
            }
        }
        throw IOException(errors.lastOrNull() ?: "APK download failed")
    }

    private fun readHeader(file: File): ByteArray = file.inputStream().use { ins ->
        val buf = ByteArray(8)
        val n = ins.read(buf)
        if (n <= 0) ByteArray(0) else buf.copyOf(n)
    }

    private fun httpGetText(urlStr: String, proxy: Proxy): String {
        val conn = (URL(urlStr).openConnection(proxy) as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 10_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "MagicDownload-Android/1.52")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun resolveRedirectUrl(startUrl: String, proxy: Proxy): String {
        var current = startUrl
        for (hop in 0 until 6) {
            val conn = (URL(current).openConnection(proxy) as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                connectTimeout = 8_000
                readTimeout = 10_000
                setRequestProperty("User-Agent", "MagicDownload-Android/1.52")
            }
            try {
                val code = conn.responseCode
                if (code in setOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")?.trim().orEmpty()
                    if (loc.isEmpty()) return current
                    current = URL(URL(current), loc).toString()
                    if (TAG_FROM_URL_REGEX.containsMatchIn(current)) return current
                    continue
                }
                return current
            } finally {
                conn.disconnect()
            }
        }
        return current
    }

    private fun downloadBinaryWithRedirects(
        startUrl: String,
        proxy: Proxy,
        dest: File,
        expectedSize: Long,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit,
    ) {
        var current = startUrl
        for (hop in 0 until 8) {
            val conn = (URL(current).openConnection(proxy) as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("User-Agent", "MagicDownload-Android/1.52")
                setRequestProperty("Accept", "application/octet-stream,*/*")
            }
            try {
                val code = conn.responseCode
                if (code in setOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")?.trim().orEmpty()
                    if (loc.isEmpty()) throw IOException("Redirect $code without Location")
                    current = URL(URL(current), loc).toString()
                    continue
                }
                if (code !in 200..299) throw IOException("HTTP $code")

                val headerLen = conn.contentLengthLong
                val total = if (headerLen > 0L) headerLen else expectedSize
                conn.inputStream.use { input ->
                    dest.outputStream().use { output ->
                        val buf = ByteArray(32 * 1024)
                        var downloaded = 0L
                        var lastEmit = 0L
                        onProgress(0, 0L, total)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            output.write(buf, 0, n)
                            downloaded += n
                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= 160L) {
                                lastEmit = now
                                val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 99) else 0
                                onProgress(pct, downloaded, total)
                            }
                        }
                        onProgress(100, downloaded, if (total > 0L) total else downloaded)
                    }
                }
                return
            } finally {
                conn.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }
}
