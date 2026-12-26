package com.xfangmin.magicdownload.engine

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.xfangmin.magicdownload.data.AppSettings
import com.xfangmin.magicdownload.data.BatchEntry
import com.xfangmin.magicdownload.data.DownloadTask
import com.xfangmin.magicdownload.data.FormatOption
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.data.ParsedMediaInfo
import com.xfangmin.magicdownload.data.PathSanitizer
import com.xfangmin.magicdownload.data.SettingsStore
import com.xfangmin.magicdownload.data.SubtitleMode
import com.xfangmin.magicdownload.data.TaskStatus
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File

class DownloadRepository(
    private val context: Context,
    private val store: SettingsStore,
) {
    fun resolveEffectiveProxy(settings: AppSettings): String {
        val manual = settings.proxyUrl.trim()
        if (manual.isNotEmpty()) return manual
        runCatching {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val proxy = cm?.defaultProxy
            val host = proxy?.host?.trim().orEmpty()
            val port = proxy?.port ?: -1
            if (host.isNotEmpty() && port > 0) return "http://$host:$port"
        }
        val sysHost = System.getProperty("http.proxyHost")?.trim().orEmpty()
        val sysPort = System.getProperty("http.proxyPort")?.trim()?.toIntOrNull() ?: -1
        if (sysHost.isNotEmpty() && sysPort > 0) return "http://$sysHost:$sysPort"
        return ""
    }

    suspend fun parseBatchPlaylist(
        url: String,
        settings: AppSettings,
        limit: Int = 50,
    ): Pair<String, List<BatchEntry>> = withContext(Dispatchers.IO) {
        val safeLimit = limit.coerceIn(1, 200)
        val effectiveProxy = resolveEffectiveProxy(settings)

        if (DouyinTikTokDirectEngine.isDouyinUrl(url)) {
            val profile = DouyinTikTokDirectEngine.expandDouyinProfileUrl(url, effectiveProxy)
            if (profile != null) {
                return@withContext DouyinProfileWebExtractor.extract(context, profile.second, safeLimit)
            }
        }

        val req = YoutubeDLRequest(url).apply {
            addOption("--flat-playlist")
            addOption("--dump-json")
            addOption("--ignore-errors")
            addOption("--no-warnings")
            addOption("--socket-timeout", "15")
            addOption("--force-ipv4")
            addOption("--playlist-end", safeLimit.toString())
            if (effectiveProxy.isNotEmpty()) {
                addOption("--proxy", effectiveProxy)
            }
            store.getCookiesFileOrNull()?.let { ck ->
                addOption("--cookies", ck.absolutePath)
            }
        }
        val resp = YoutubeDL.getInstance().execute(req)
        val entries = mutableListOf<BatchEntry>()
        var author = ""
        for (line in resp.out.lineSequence()) {
            val t = line.trim()
            if (!t.startsWith("{")) continue
            runCatching {
                val j = org.json.JSONObject(t)
                val id = j.optString("id").trim()
                var link = j.optString("webpage_url").ifBlank { j.optString("url") }.trim()
                if (link.isNotEmpty() && !link.startsWith("http", ignoreCase = true) && id.isNotEmpty()) {
                    link = "https://www.youtube.com/watch?v=$id"
                }
                if (link.isEmpty()) return@runCatching
                val title = j.optString("title").ifBlank { j.optString("fulltitle") }.ifBlank { id.ifBlank { link } }
                val up = j.optString("uploader").ifBlank { j.optString("channel") }.ifBlank { j.optString("playlist_uploader") }
                if (author.isEmpty() && up.isNotEmpty()) author = up
                entries += BatchEntry(
                    id = id.ifBlank { link.hashCode().toString() },
                    title = title,
                    url = link,
                    author = up,
                    durationSec = j.optLong("duration", 0L),
                    thumbnail = j.optString("thumbnail"),
                )
            }
        }
        author to entries
    }

    suspend fun parseVideoInfo(url: String, settings: AppSettings): ParsedMediaInfo = withContext(Dispatchers.IO) {
        val effectiveProxy = resolveEffectiveProxy(settings)
        if (DouyinTikTokDirectEngine.isDouyinUrl(url)) {
            runCatching { DouyinTikTokDirectEngine.parseDouyinInfo(url, effectiveProxy) }
                .getOrNull()
                ?.let { return@withContext it }
        }
        val isYoutube = url.contains("youtube.com", ignoreCase = true) || url.contains("youtu.be", ignoreCase = true)
        val req = YoutubeDLRequest(url).apply {
            addOption("--no-playlist")
            addOption("--socket-timeout", "15")
            addOption("--force-ipv4")
            addOption("--no-warnings")
            addOption("--no-check-formats")
            if (isYoutube) {
                addOption("--remote-components", "ejs:github")
            }
            if (effectiveProxy.isNotEmpty()) {
                addOption("--proxy", effectiveProxy)
            }
            store.getCookiesFileOrNull()?.let { ck ->
                addOption("--cookies", ck.absolutePath)
            }
        }
        val info = YoutubeDL.getInstance().getInfo(req)
        val dur = info.duration.toLong()
        val formats = info.formats.orEmpty()

        val videoByHeight = linkedMapOf<Int, FormatOption>()
        val combined = formats
            .filter { (it.vcodec ?: "none") != "none" && (it.acodec ?: "none") != "none" && it.height > 0 }
            .sortedByDescending { it.height }
        val videoOnly = formats
            .filter { (it.vcodec ?: "none") != "none" && (it.acodec ?: "none") == "none" && it.height > 0 }
            .sortedWith(
                compareByDescending<com.yausername.youtubedl_android.mapper.VideoFormat> { it.height }
                    .thenByDescending { it.ext == "mp4" || (it.vcodec ?: "").startsWith("avc", ignoreCase = true) }
                    .thenByDescending { it.tbr }
            )

        fun qualityLabel(h: Int): String = when {
            h >= 4320 -> "8K"
            h >= 2160 -> "4K"
            h >= 1440 -> "2K"
            else -> "${h}p"
        }

        for (f in combined) {
            if (!videoByHeight.containsKey(f.height)) {
                val est = if (f.fileSize > 0L) f.fileSize else f.fileSizeApproximate
                videoByHeight[f.height] = FormatOption(
                    formatId = f.formatId ?: "bestvideo+bestaudio/best",
                    quality = qualityLabel(f.height),
                    height = f.height,
                    ext = "mp4",
                    filesizeBytes = est,
                    filesizeLabel = SpeedSmoother.formatSize(est),
                    needsMerge = false,
                    mediaType = MediaType.VIDEO,
                )
            }
        }
        for (f in videoOnly) {
            if (!videoByHeight.containsKey(f.height)) {
                val estRaw = if (f.fileSize > 0L) f.fileSize else f.fileSizeApproximate
                val est = if (estRaw > 0L) (estRaw * 1.08).toLong() else 0L
                val fid = f.formatId?.takeIf { it.isNotBlank() }
                videoByHeight[f.height] = FormatOption(
                    formatId = if (fid != null) {
                        "$fid+bestaudio[ext=m4a]/$fid+bestaudio/bestvideo[height<=${f.height}]+bestaudio/best[height<=${f.height}]/best"
                    } else {
                        "bestvideo[height<=${f.height}]+bestaudio/best[height<=${f.height}]/best"
                    },
                    quality = qualityLabel(f.height),
                    height = f.height,
                    ext = "mp4",
                    filesizeBytes = est,
                    filesizeLabel = if (est > 0L) "~${SpeedSmoother.formatSize(est)}" else "",
                    needsMerge = true,
                    mediaType = MediaType.VIDEO,
                )
            }
        }

        val videoOptions = videoByHeight.values.sortedByDescending { it.height }.ifEmpty {
            listOf(
                FormatOption(
                    formatId = "bestvideo+bestaudio/best",
                    quality = "Best MP4",
                    height = 1080,
                    needsMerge = true,
                    mediaType = MediaType.VIDEO,
                )
            )
        }

        val audioOptions = listOf(
            FormatOption(
                formatId = "bestaudio/best",
                quality = "MP3 High",
                ext = "mp3",
                needsMerge = false,
                mediaType = MediaType.AUDIO,
            )
        )

        ParsedMediaInfo(
            id = info.id ?: "",
            url = url,
            title = info.title ?: "Video",
            uploader = info.uploader ?: "",
            thumbnail = info.thumbnail ?: "",
            durationSec = dur,
            durationLabel = if (dur > 0) SpeedSmoother.formatEtaSeconds(dur.toInt()) else "",
            videoFormats = videoOptions,
            audioFormats = audioOptions,
        )
    }

    private fun resolveTargetHeight(qualityLabel: String): Int {
        val q = qualityLabel.uppercase()
        return when {
            q.contains("8K") -> 4320
            q.contains("4K") -> 2160
            q.contains("2K") -> 1440
            else -> Regex("""(\d{3,4})p""").find(qualityLabel)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 1080
        }
    }

    private fun buildDownloadRequest(
        task: DownloadTask,
        settings: AppSettings,
        effectiveProxy: String,
        template: String,
        useAria2: Boolean,
        isYoutube: Boolean,
        hasClip: Boolean,
        formatExpr: String,
        useCookies: Boolean,
        extraYoutubeClients: String?,
        allowRemuxVideo: Boolean,
    ): YoutubeDLRequest = YoutubeDLRequest(task.url).apply {
        addOption("--newline")
        addOption("--no-warnings")
        addOption("--no-mtime")
        addOption("--no-playlist")
        addOption("--force-ipv4")
        addOption("--retries", "5")
        addOption("--fragment-retries", "8")
        addOption("-o", template)

        if (isYoutube) {
            addOption("--remote-components", "ejs:github")
            if (!extraYoutubeClients.isNullOrBlank()) {
                addOption("--extractor-args", "youtube:player_client=$extraYoutubeClients")
            }
        }

        if (effectiveProxy.isNotEmpty()) {
            addOption("--proxy", effectiveProxy)
        }
        if (useCookies) {
            store.getCookiesFileOrNull()?.let { ck ->
                addOption("--cookies", ck.absolutePath)
            }
        }

        if (useAria2) {
            addOption("--downloader", "aria2c")
            addOption("--downloader-args", "aria2c:-x 8 -s 8 -k 1M --file-allocation=none --max-tries=5")
        } else {
            addOption("-N", "4")
            if (!isYoutube) {
                addOption("--http-chunk-size", "10M")
            }
        }

        if (task.mediaType == MediaType.AUDIO) {
            addOption("-f", formatExpr.ifBlank { "bestaudio/best" })
            addOption("-x")
            addOption("--audio-format", "mp3")
            addOption("--audio-quality", "0")
        } else {
            addOption("-f", formatExpr.ifBlank { "bestvideo+bestaudio/best" })
            if (allowRemuxVideo) {
                addOption("--remux-video", "mp4")
            }
            addOption("--merge-output-format", "mp4")
        }

        if (hasClip) {
            val s = task.clipStart.ifBlank { "0" }
            val e = task.clipEnd.ifBlank { "inf" }
            addOption("--download-sections", "*$s-$e")
            addOption("--force-keyframes-at-cuts")
        }

        if (task.subtitleMode != SubtitleMode.NONE) {
            val langs = when (task.subtitleMode) {
                SubtitleMode.ZH -> "zh-Hans,zh-Hant,zh.*,zh"
                SubtitleMode.EN -> "en.*,en"
                SubtitleMode.BILINGUAL -> "zh-Hans,zh-Hant,zh.*,zh,en.*,en"
                SubtitleMode.ALL -> "all"
                SubtitleMode.NONE -> ""
            }
            if (langs.isNotEmpty()) {
                addOption("--write-subs")
                addOption("--write-auto-subs")
                addOption("--sub-langs", langs)
                addOption("--sub-format", "srt/best")
                addOption("--convert-subs", "srt")
                if (task.embedSubs && task.mediaType != MediaType.AUDIO) {
                    addOption("--embed-subs")
                }
            }
        }

        if (task.embedMeta) {
            addOption("--embed-thumbnail")
            addOption("--add-metadata")
        }
    }

    suspend fun downloadTask(
        task: DownloadTask,
        settings: AppSettings,
        onUpdate: (progress: Float, speedBps: Long, etaLabel: String, status: TaskStatus) -> Unit,
    ): File = withContext(Dispatchers.IO) {
        val safeTitle = PathSanitizer.sanitizeFolderName(task.title).ifEmpty { "video_${task.id}" }.take(64)
        val workDir = File(context.cacheDir, "dl_work/${task.id}").apply {
            if (exists()) deleteRecursively()
            mkdirs()
        }
        val template = File(workDir, "$safeTitle [${task.id}].%(ext)s").absolutePath
        val isYoutube = task.url.contains("youtube.com", ignoreCase = true) || task.url.contains("youtu.be", ignoreCase = true)
        val hasClip = task.clipStart.isNotBlank() || task.clipEnd.isNotBlank()
        val useAria2 = settings.useAria2 && !isYoutube && !hasClip
        val effectiveProxy = resolveEffectiveProxy(settings)
        val hasCookies = store.getCookiesFileOrNull() != null
        val targetHeight = resolveTargetHeight(task.quality)
        val relaxedFmt = if (task.mediaType == MediaType.AUDIO) {
            "bestaudio/best"
        } else {
            "bestvideo[height<=$targetHeight]+bestaudio/best[height<=$targetHeight]/bestvideo+bestaudio/best"
        }

        suspend fun runAttempt(
            formatExpr: String,
            useCookies: Boolean,
            extraYoutubeClients: String?,
            allowRemuxVideo: Boolean,
            targetTask: DownloadTask = task,
        ) {
            val req = buildDownloadRequest(
                task = targetTask,
                settings = settings,
                effectiveProxy = effectiveProxy,
                template = template,
                useAria2 = useAria2,
                isYoutube = isYoutube,
                hasClip = hasClip,
                formatExpr = formatExpr,
                useCookies = useCookies,
                extraYoutubeClients = extraYoutubeClients,
                allowRemuxVideo = allowRemuxVideo,
            )
            val smoother = SpeedSmoother()
            YoutubeDL.getInstance().execute(req, task.id) { progress, etaInSeconds, line ->
                val rawSpeed = SpeedSmoother.parseLineSpeedBps(line)
                val smoothSpeed = smoother.record(rawSpeed)
                val eta = smoother.smoothEta(etaInSeconds)
                val merging = line?.contains("[Merger]", ignoreCase = true) == true ||
                    line?.contains("ExtractAudio", ignoreCase = true) == true
                val st = if (merging) TaskStatus.MERGING else TaskStatus.DOWNLOADING
                onUpdate(
                    progress.coerceIn(0f, 99.9f),
                    if (merging) 0L else smoothSpeed,
                    if (merging) "" else eta,
                    st,
                )
            }
        }

        try {
            // Fast native clean-stream path for Douyin videos (Evil0ctal DTK v5 style)
            val canTryDouyinDirect = DouyinTikTokDirectEngine.isDouyinUrl(task.url) &&
                task.mediaType == MediaType.VIDEO &&
                !hasClip &&
                task.subtitleMode == SubtitleMode.NONE
            if (canTryDouyinDirect) {
                val directDst = File(workDir, "$safeTitle [${task.id}].mp4")
                val directOk = runCatching {
                    DouyinTikTokDirectEngine.downloadTask(
                        url = task.url,
                        formatId = task.formatId,
                        destFile = directDst,
                        proxyUrl = effectiveProxy,
                    ) { progress, speedBps, etaLabel ->
                        onUpdate(progress, speedBps, etaLabel, TaskStatus.DOWNLOADING)
                    }
                }.isSuccess
                if (directOk && directDst.exists() && directDst.length() > 0L) {
                    return@withContext publishFileToDownloads(directDst, settings, task.mediaType, task.subFolder)
                }
                workDir.listFiles()?.forEach { it.deleteRecursively() }
            }

            val ytdlpFmt = if (task.formatId.startsWith("dtk-native:")) {
                if (task.mediaType == MediaType.AUDIO) "bestaudio/best" else "bestvideo+bestaudio/best"
            } else {
                task.formatId
            }
            val effectiveUrl = if (DouyinTikTokDirectEngine.isDouyinUrl(task.url)) {
                DouyinTikTokDirectEngine.canonicalizeFallbackUrl(task.url)
            } else {
                task.url
            }
            val fallbackTask = if (effectiveUrl != task.url) task.copy(url = effectiveUrl) else task

            try {
            try {
                runAttempt(
                    formatExpr = ytdlpFmt,
                    useCookies = hasCookies,
                    extraYoutubeClients = null,
                    allowRemuxVideo = !task.needsMerge,
                    targetTask = fallbackTask,
                )
            } catch (firstErr: Throwable) {
                val errMsg = firstErr.message.orEmpty().lowercase()
                val shouldRetryYoutube = isYoutube && listOf(
                    "requested format is not available",
                    "n challenge",
                    "challenge solver",
                    "ejs",
                    "http error 403",
                ).any { errMsg.contains(it) }
                if (!shouldRetryYoutube) throw firstErr

                workDir.listFiles()?.forEach { it.deleteRecursively() }
                try {
                    runAttempt(
                        formatExpr = relaxedFmt,
                        useCookies = hasCookies,
                        extraYoutubeClients = "android_vr,android,web",
                        allowRemuxVideo = false,
                    )
                } catch (secondErr: Throwable) {
                    val secondMsg = secondErr.message.orEmpty().lowercase()
                    val cookieOrFmtFail = hasCookies && listOf(
                        "requested format is not available",
                        "sign in to confirm",
                        "not a bot",
                        "cookies are no longer valid",
                    ).any { secondMsg.contains(it) }
                    if (!cookieOrFmtFail) throw secondErr

                    workDir.listFiles()?.forEach { it.deleteRecursively() }
                    runAttempt(
                        formatExpr = if (task.mediaType == MediaType.AUDIO) "bestaudio/best" else "bestvideo+bestaudio/best",
                        useCookies = false,
                        extraYoutubeClients = "android_vr,web",
                        allowRemuxVideo = false,
                    )
                }
            }

            } catch (nonYtErr: Throwable) {
                if (!isTransientNetworkError(nonYtErr.message.orEmpty())) throw nonYtErr
                var lastNetErr: Throwable = nonYtErr
                var succeeded = false
                for (attempt in 0 until 2) {
                    delay(backoffDelayMs(attempt))
                    workDir.listFiles()?.forEach { it.deleteRecursively() }
                    try {
                        runAttempt(
                            formatExpr = ytdlpFmt,
                            useCookies = hasCookies,
                            extraYoutubeClients = if (isYoutube) "android_vr,android,web" else null,
                            allowRemuxVideo = !task.needsMerge,
                        )
                        succeeded = true
                        break
                    } catch (retryErr: Throwable) {
                        lastNetErr = retryErr
                        if (!isTransientNetworkError(retryErr.message.orEmpty())) throw retryErr
                    }
                }
                if (!succeeded) throw lastNetErr
            }

            val finished = workDir.listFiles()
                ?.filter { f ->
                    f.isFile &&
                        f.length() > 0L &&
                        !f.name.endsWith(".part", ignoreCase = true) &&
                        !f.name.endsWith(".ytdl", ignoreCase = true) &&
                        !f.name.endsWith(".aria2", ignoreCase = true) &&
                        !f.name.endsWith(".temp", ignoreCase = true) &&
                        !f.name.endsWith(".tmp", ignoreCase = true)
                }
                .orEmpty()

            val subExts = setOf("srt", "vtt", "ass")
            val mediaExts = setOf("mp4", "mkv", "webm", "mov", "mp3", "m4a", "opus", "aac", "flac")
            val primary = finished
                .filter { it.extension.lowercase() !in subExts }
                .sortedWith(
                    compareByDescending<File> { it.extension.lowercase() in mediaExts }
                        .thenByDescending { it.length() }
                )
                .firstOrNull()
                ?: finished.maxByOrNull { it.lastModified() }
                ?: throw IllegalStateException("Output file not found in ${workDir.absolutePath}")

            val sidecarSubs = finished.filter { it != primary && it.extension.lowercase() in subExts }
            for (sub in sidecarSubs) {
                runCatching { publishFileToDownloads(sub, settings, task.mediaType, task.subFolder) }
            }

            publishFileToDownloads(primary, settings, task.mediaType, task.subFolder)
        } finally {
            runCatching { workDir.deleteRecursively() }
        }
    }

    private fun mimeForFile(file: File, mediaType: MediaType): String = when (file.extension.lowercase()) {
        "mp4", "m4v" -> "video/mp4"
        "mkv" -> "video/x-matroska"
        "webm" -> "video/webm"
        "mov" -> "video/quicktime"
        "mp3" -> "audio/mpeg"
        "m4a", "aac" -> "audio/mp4"
        "opus" -> "audio/opus"
        "flac" -> "audio/flac"
        "srt" -> "application/x-subrip"
        "vtt" -> "text/vtt"
        "ass" -> "text/plain"
        else -> if (mediaType == MediaType.AUDIO) "audio/*" else "video/*"
    }

    private fun publishFileToDownloads(
        src: File,
        settings: AppSettings,
        mediaType: MediaType,
        subFolder: String,
    ): File {
        val relSegments = store.resolveRelativeSegments(settings, mediaType, subFolder)
        val publicBase = store.resolvePublicBaseDownloadsDir()
        var publicTargetDir = publicBase
        for (seg in relSegments.drop(1)) {
            publicTargetDir = File(publicTargetDir, seg)
        }

        // Try direct copy to public Downloads when filesystem grants write access
        if (store.isDirWritable(publicTargetDir)) {
            val directDst = File(publicTargetDir, src.name)
            val copied = runCatching {
                src.inputStream().use { input ->
                    directDst.outputStream().use { output -> input.copyTo(output) }
                }
                directDst.exists() && directDst.length() == src.length()
            }.getOrDefault(false)
            if (copied) {
                MediaScannerConnection.scanFile(context, arrayOf(directDst.absolutePath), null, null)
                return directDst
            }
        }

        // Scoped Storage MediaStore.Downloads fallback for Android 10+ (API 29+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val relativePath = (listOf(Environment.DIRECTORY_DOWNLOADS) + relSegments).joinToString("/")
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, src.name)
                put(MediaStore.Downloads.MIME_TYPE, mimeForFile(src, mediaType))
                put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = runCatching { resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) }.getOrNull()
            if (uri != null) {
                val ok = runCatching {
                    resolver.openOutputStream(uri)?.use { out ->
                        src.inputStream().use { input -> input.copyTo(out) }
                    } ?: error("openOutputStream returned null")
                    val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                    resolver.update(uri, done, null, null)
                    true
                }.getOrDefault(false)
                if (ok) {
                    val expectedPublic = File(publicTargetDir, src.name)
                    MediaScannerConnection.scanFile(context, arrayOf(expectedPublic.absolutePath), null, null)
                    return expectedPublic
                } else {
                    runCatching { resolver.delete(uri, null, null) }
                }
            }
        }

        // Final fallback: app-private external Downloads folder
        val appDir = store.resolveTargetDir(settings, mediaType, subFolder)
        val appDst = File(appDir, src.name)
        src.inputStream().use { input ->
            appDst.outputStream().use { output -> input.copyTo(output) }
        }
        MediaScannerConnection.scanFile(context, arrayOf(appDst.absolutePath), null, null)
        return appDst
    }

    fun cancelTask(taskId: String) {
        runCatching { YoutubeDL.getInstance().destroyProcessById(taskId) }
    }

    suspend fun updateYtDlp(settings: AppSettings): String = withContext(Dispatchers.IO) {
        YtDlpUpdater.update(context, resolveEffectiveProxy(settings))
    }

    companion object {
        private val RETRY_DELAYS_MS = longArrayOf(1_000L, 2_000L, 5_000L)

        fun backoffDelayMs(attemptIndex: Int): Long {
            if (attemptIndex <= 0) return RETRY_DELAYS_MS[0]
            return RETRY_DELAYS_MS[minOf(attemptIndex, RETRY_DELAYS_MS.lastIndex)]
        }

        fun isTransientNetworkError(rawErr: String): Boolean {
            val s = rawErr.lowercase()
            return listOf(
                "timed out", "timeout", "http error 429", "http error 502",
                "http error 503", "http error 504", "connection reset",
                "broken pipe", "urlopen error", "temporary failure",
            ).any { s.contains(it) }
        }
    }
}
