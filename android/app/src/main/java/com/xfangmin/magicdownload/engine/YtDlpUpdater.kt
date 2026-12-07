package com.xfangmin.magicdownload.engine

import android.content.Context
import android.util.Log
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.net.URL

object YtDlpUpdater {
    private const val PREF_NAME = "magic_download_prefs"
    private const val KEY_VER = "ytdlp_bin_ver"
    private const val KEY_MTIME = "ytdlp_bin_mtime"
    private const val KEY_SIZE = "ytdlp_bin_size"

    private const val OFFICIAL_LATEST_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    private const val GH_PROXY_URL = "https://gh-proxy.com/$OFFICIAL_LATEST_URL"
    private const val GH_FAST_URL = "https://ghfast.top/$OFFICIAL_LATEST_URL"

    private val VERSION_REGEX = Regex("""\b(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)\b""")

    fun parseJavaProxy(proxyUrl: String?): Proxy? {
        val raw = proxyUrl?.trim().orEmpty()
        if (raw.isEmpty()) return null
        return runCatching {
            val normalized = if (raw.contains("://")) raw else "http://$raw"
            val uri = URI(normalized)
            val scheme = (uri.scheme ?: "http").lowercase()
            val host = uri.host?.trim().orEmpty()
            if (host.isEmpty()) return@runCatching null
            val defaultPort = if (scheme.startsWith("socks")) 1080 else 80
            val port = if (uri.port > 0) uri.port else defaultPort
            val type = when {
                scheme.startsWith("socks") -> Proxy.Type.SOCKS
                scheme == "http" || scheme == "https" -> Proxy.Type.HTTP
                else -> return@runCatching null
            }
            Proxy(type, InetSocketAddress(host, port))
        }.getOrNull()
    }

    fun isValidYtDlpBinaryHeader(prefixBytes: ByteArray): Boolean {
        if (prefixBytes.size < 3) return false
        val isShebang = prefixBytes[0] == '#'.code.toByte() &&
            prefixBytes[1] == '!'.code.toByte() &&
            prefixBytes[2] == '/'.code.toByte()
        if (isShebang) return true
        if (prefixBytes.size < 4) return false
        return prefixBytes[0] == 0x50.toByte() &&
            prefixBytes[1] == 0x4B.toByte() &&
            prefixBytes[2] == 0x03.toByte() &&
            prefixBytes[3] == 0x04.toByte()
    }

    fun parseVersionOutput(rawStdout: String?): String {
        val text = rawStdout?.trim().orEmpty()
        if (text.isEmpty()) return ""
        return VERSION_REGEX.find(text)?.groupValues?.getOrNull(1).orEmpty()
    }

    fun targetBinaryFile(context: Context): File =
        File(File(context.noBackupFilesDir, "youtubedl-android/yt-dlp"), "yt-dlp")

    fun detectInstalledVersion(context: Context, forceProbe: Boolean = false): String {
        val bin = targetBinaryFile(context)
        val prefs = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
        val mtime = if (bin.exists()) bin.lastModified() else 0L
        val size = if (bin.exists()) bin.length() else 0L
        if (!forceProbe && bin.exists() && mtime > 0L && size > 0L) {
            val cachedVer = prefs.getString(KEY_VER, "").orEmpty()
            val cachedMtime = prefs.getLong(KEY_MTIME, -1L)
            val cachedSize = prefs.getLong(KEY_SIZE, -1L)
            if (cachedVer.isNotBlank() && cachedMtime == mtime && cachedSize == size) {
                return cachedVer
            }
        }

        val probed = runCatching {
            val req = YoutubeDLRequest(emptyList<String>()).apply { addOption("--version") }
            val resp = YoutubeDL.getInstance().execute(req, null, null)
            parseVersionOutput(resp.out)
        }.getOrDefault("")

        val ver = probed.ifBlank {
            runCatching { YoutubeDL.getInstance().version(context) ?: "" }.getOrDefault("")
        }
        if (ver.isNotBlank() && bin.exists()) {
            prefs.edit()
                .putString(KEY_VER, ver)
                .putLong(KEY_MTIME, bin.lastModified())
                .putLong(KEY_SIZE, bin.length())
                .apply()
        }
        return ver
    }

    fun update(context: Context, effectiveProxy: String): String {
        val candidates = mutableListOf<Pair<String, Proxy>>()
        parseJavaProxy(effectiveProxy)?.let { p ->
            candidates.add(OFFICIAL_LATEST_URL to p)
        }
        candidates.add(OFFICIAL_LATEST_URL to Proxy.NO_PROXY)
        candidates.add(GH_PROXY_URL to Proxy.NO_PROXY)
        candidates.add(GH_FAST_URL to Proxy.NO_PROXY)

        val target = targetBinaryFile(context)
        target.parentFile?.mkdirs()

        val errors = mutableListOf<String>()
        for ((urlStr, proxy) in candidates) {
            val tmpFile = File.createTempFile("yt-dlp-dl-", ".tmp", context.cacheDir)
            try {
                downloadWithRedirects(urlStr, proxy, tmpFile)
                if (tmpFile.length() < 1_000_000L) {
                    throw IOException("Downloaded file too small (${tmpFile.length()} bytes)")
                }
                val header = tmpFile.inputStream().use { ins ->
                    val buf = ByteArray(8)
                    val n = ins.read(buf)
                    if (n <= 0) ByteArray(0) else buf.copyOf(n)
                }
                if (!isValidYtDlpBinaryHeader(header)) {
                    throw IOException("Invalid yt-dlp binary header")
                }

                val staged = File(target.parentFile, "yt-dlp.new")
                if (staged.exists()) staged.delete()
                tmpFile.inputStream().use { input ->
                    staged.outputStream().use { output -> input.copyTo(output) }
                }
                staged.setExecutable(true, false)
                if (target.exists() && !target.delete()) {
                    throw IOException("Cannot overwrite existing yt-dlp binary")
                }
                if (!staged.renameTo(target)) {
                    staged.copyTo(target, overwrite = true)
                    staged.delete()
                }
                target.setExecutable(true, false)

                val verified = detectInstalledVersion(context, forceProbe = true)
                Log.i("MagicDownload", "yt-dlp updated cleanly from $urlStr -> $verified")
                return verified.ifBlank { "latest" }
            } catch (t: Throwable) {
                val msg = "${urlStr.substringBefore("/https://").substringBefore("/yt-dlp")}: ${t.message ?: t.javaClass.simpleName}"
                Log.w("MagicDownload", "yt-dlp update candidate failed: $msg")
                errors.add(msg)
            } finally {
                runCatching { tmpFile.delete() }
            }
        }
        throw IOException(errors.lastOrNull() ?: "All yt-dlp update sources failed")
    }

    private fun downloadWithRedirects(startUrl: String, proxy: Proxy, dest: File) {
        var current = startUrl
        for (hop in 0 until 8) {
            val conn = (URL(current).openConnection(proxy) as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 45_000
                setRequestProperty("User-Agent", "MagicDownload-Android/1.48")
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
                if (code !in 200..299) {
                    throw IOException("HTTP $code")
                }
                conn.inputStream.use { input ->
                    dest.outputStream().use { output -> input.copyTo(output) }
                }
                return
            } finally {
                conn.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }
}
