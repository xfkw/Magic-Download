package com.xfangmin.magicdownload.engine

import com.xfangmin.magicdownload.data.FormatOption
import com.xfangmin.magicdownload.data.MediaType
import com.xfangmin.magicdownload.data.ParsedMediaInfo
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URL
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Native Douyin clean-stream engine inspired by Evil0ctal/Douyin_TikTok_Download_API v5.
 * Zero extra dependencies: uses HttpURLConnection + org.json + MessageDigest.
 *
 * Implements:
 * 1. Hop-by-hop safe short-link expansion with allowlist & loop guard.
 * 2. Clean-stream parsing (_ROUTER_DATA / RENDER_DATA, playwm -> play normalization).
 * 3. Risk-control detection so callers fall back seamlessly to yt-dlp.
 * 4. Multi-mirror failover, strict Content-Type check, .part spool + SHA-256 + atomic rename,
 *    and same-mirror Range + If-Range resume (up to 3 times with 1s -> 2s -> 4s backoff).
 */
object DouyinTikTokDirectEngine {
    const val DOUYIN_REFERER = "https://www.douyin.com/"
    private const val MOBILE_SAFARI_UA =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1"
    private const val DESKTOP_CHROME_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    private const val MAX_REDIRECTS = 5
    private const val MAX_RESUMES = 3
    private const val MAX_VIDEO_BYTES = 1024L * 1024L * 1024L
    private const val CACHE_TTL_MS = 20L * 60L * 1000L
    private val RESUME_WAITS_MS = longArrayOf(1_000L, 2_000L, 4_000L)

    val DOUYIN_DOMAINS = setOf("douyin.com", "iesdouyin.com", "amemv.com")
    val MEDIA_CDN_DOMAINS = setOf(
        "douyinvod.com", "bytecdn.cn", "bytedance.com", "douyinpic.com",
        "ibytedtos.com", "byteimg.com", "snssdk.com", "amemv.com",
        "douyin.com", "iesdouyin.com", "zjcdn.com", "akamaized.net",
    )
    private val RISK_STATUS_CODES = setOf(8, 2154, 2156, 10000, 10001)

    data class StreamCandidate(
        val formatId: String,
        val quality: String,
        val width: Int,
        val height: Int,
        val bitrate: Long,
        val sizeBytes: Long,
        val mirrors: List<String>,
    )

    data class ParsedDouyinPlan(
        val id: String,
        val title: String,
        val uploader: String,
        val thumbnail: String,
        val durationSec: Long,
        val streams: List<StreamCandidate>,
        val cachedAtMs: Long = System.currentTimeMillis(),
    )

    data class TransferResult(
        val file: File,
        val bytes: Long,
        val sha256: String,
        val host: String,
        val resumes: Int,
    )

    private val planCache = ConcurrentHashMap<String, ParsedDouyinPlan>()

    fun isDouyinUrl(rawUrl: String): Boolean {
        val url = extractFirstUrl(rawUrl) ?: return false
        return runCatching {
            val u = URL(url)
            (u.protocol == "https" || u.protocol == "http") && isAllowedDomain(u.host, DOUYIN_DOMAINS)
        }.getOrDefault(false)
    }

    fun isAllowedDomain(host: String?, allowedDomains: Set<String>): Boolean {
        val h = host?.trim()?.lowercase()?.removeSuffix(".") ?: return false
        if (h.isEmpty()) return false
        return allowedDomains.any { d ->
            val clean = d.trim().lowercase().removePrefix(".")
            h == clean || h.endsWith(".$clean")
        }
    }

    fun isPrivateOrLoopbackHost(host: String?): Boolean {
        val h = host?.trim()?.lowercase()?.removePrefix("[")?.removeSuffix("]")?.removeSuffix(".")
            ?: return true
        if (h.isEmpty() || h == "localhost" || h.endsWith(".local") || h == "0.0.0.0" || h == "::1") {
            return true
        }
        if (h.startsWith("::ffff:")) {
            return isPrivateOrLoopbackHost(h.removePrefix("::ffff:"))
        }
        val v4 = Regex("""^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$""").matchEntire(h)
        if (v4 != null) {
            val a = v4.groupValues[1].toIntOrNull() ?: return true
            val b = v4.groupValues[2].toIntOrNull() ?: return true
            return a == 127 || a == 10 || a == 0 ||
                (a == 169 && b == 254) ||
                (a == 172 && b in 16..31) ||
                (a == 192 && b == 168)
        }
        if (h.contains(':')) {
            return h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")
        }
        return false
    }

    fun canonicalizeFallbackUrl(rawUrl: String): String {
        val clean = extractFirstUrl(rawUrl) ?: return rawUrl
        val id = extractDouyinItemId(clean)
        if (id != null && isDouyinUrl(clean) && !Regex("""/(?:video|note)/\d{6,}""").containsMatchIn(clean)) {
            return "https://www.douyin.com/video/$id"
        }
        return clean
    }

    fun extractFirstUrl(text: String): String? {
        val m = Regex("""https?://[^\s<>"'`，。！？；：、（）【】《》]+""", RegexOption.IGNORE_CASE).find(text)
            ?: return null
        return m.value.trimEnd('.', ',', ';', ':', '!', '?', ')', ']')
    }

    fun extractDouyinItemId(rawUrl: String): String? {
        val url = extractFirstUrl(rawUrl) ?: return null
        return runCatching {
            val u = URL(url)
            val path = u.path.orEmpty()
            val match = Regex("""/(?:video|note|slides)/(\d{6,})""").find(path)
                ?: Regex("""/share/(?:video|note)/(\d{6,})""").find(path)
            if (match != null) return@runCatching match.groupValues[1]
            val q = u.query.orEmpty()
            Regex("""(?:^|&)modal_id=(\d{6,})(?:&|$)""").find(q)?.groupValues?.get(1)
        }.getOrNull()
    }

    fun extractDouyinSecUid(rawUrl: String): String? {
        val url = extractFirstUrl(rawUrl) ?: return null
        return runCatching {
            val u = URL(url)
            if (!isAllowedDomain(u.host, DOUYIN_DOMAINS)) return@runCatching null
            val path = u.path.orEmpty()
            val match = Regex("""/(?:share/)?user/(MS4wLjABAAAA[A-Za-z0-9_-]+)""").find(path)
            if (match != null) return@runCatching match.groupValues[1]
            val q = u.query.orEmpty()
            Regex("""(?:^|&)(?:sec_uid|sec_user_id)=(MS4wLjABAAAA[A-Za-z0-9_-]+)(?:&|$)""").find(q)?.groupValues?.get(1)
        }.getOrNull()
    }

    fun expandDouyinProfileUrl(
        rawUrl: String,
        proxyUrl: String = "",
        maxHops: Int = MAX_REDIRECTS,
    ): Pair<String, String>? {
        var current = extractFirstUrl(rawUrl) ?: return null
        val proxy = buildProxy(proxyUrl)
        val visited = mutableSetOf<String>()
        for (hop in 0..maxHops) {
            val u = runCatching { URL(current) }.getOrNull() ?: return null
            if (u.protocol != "http" && u.protocol != "https") return null
            if (!isAllowedDomain(u.host, DOUYIN_DOMAINS)) return null
            val secUid = extractDouyinSecUid(current)
            if (secUid != null) return current to secUid
            if (extractDouyinItemId(current) != null) return null
            if (!visited.add(current)) return null
            if (hop == maxHops) break
            val conn = openConnection(
                current,
                mapOf(
                    "User-Agent" to MOBILE_SAFARI_UA,
                    "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                ),
                proxy,
            )
            try {
                val code = conn.responseCode
                val loc = conn.getHeaderField("Location")
                if (code in 300..399 && !loc.isNullOrBlank()) {
                    current = URL(u, loc).toString()
                    continue
                }
                break
            } finally {
                conn.disconnect()
            }
        }
        val finalSec = extractDouyinSecUid(current) ?: return null
        return current to finalSec
    }

    fun primeFromRawAweme(aweme: JSONObject): Boolean {
        return runCatching {
            val id = aweme.optString("aweme_id").trim()
            if (id.isEmpty()) return@runCatching false
            val desc = aweme.optString("desc").trim()
            val title = if (desc.isNotEmpty()) desc.take(120) else "douyin_$id"
            val authorObj = aweme.optJSONObject("author")
            val uploader = authorObj?.optString("nickname").orEmpty().ifBlank {
                authorObj?.optString("unique_id").orEmpty()
            }
            val video = aweme.optJSONObject("video") ?: return@runCatching false
            val durationRaw = video.optLong("duration", 0L)
            val durationSec = if (durationRaw > 1000L) durationRaw / 1000L else durationRaw
            val thumbnail = urlList(video.optJSONObject("cover"), false).firstOrNull()
                ?: urlList(video.optJSONObject("origin_cover"), false).firstOrNull()
                .orEmpty()

            val rawCandidates = mutableListOf<StreamCandidate>()
            val bitRates = video.optJSONArray("bit_rate")
            if (bitRates != null) {
                for (i in 0 until bitRates.length()) {
                    val gear = bitRates.optJSONObject(i) ?: continue
                    val addr = gear.optJSONObject("play_addr") ?: continue
                    val mirrors = urlList(addr, true)
                    if (mirrors.isEmpty()) continue
                    val w = addr.optInt("width", video.optInt("width", 0))
                    val h = addr.optInt("height", video.optInt("height", 0))
                    rawCandidates += StreamCandidate(
                        formatId = "",
                        quality = qualityLabel(h, w),
                        width = w,
                        height = h,
                        bitrate = gear.optLong("bit_rate", 0L),
                        sizeBytes = addr.optLong("data_size", 0L),
                        mirrors = mirrors,
                    )
                }
            }
            val playAddr = video.optJSONObject("play_addr")
            val playMirrors = urlList(playAddr, true)
            if (playMirrors.isNotEmpty()) {
                val w = playAddr?.optInt("width", video.optInt("width", 0)) ?: video.optInt("width", 0)
                val h = playAddr?.optInt("height", video.optInt("height", 0)) ?: video.optInt("height", 0)
                rawCandidates += StreamCandidate(
                    formatId = "",
                    quality = qualityLabel(h, w),
                    width = w,
                    height = h,
                    bitrate = 0L,
                    sizeBytes = playAddr?.optLong("data_size", 0L) ?: 0L,
                    mirrors = playMirrors,
                )
            }
            if (rawCandidates.isEmpty()) return@runCatching false

            val sorted = rawCandidates.sortedWith(
                compareByDescending<StreamCandidate> { it.width * it.height }
                    .thenByDescending { it.bitrate }
            )
            val merged = linkedMapOf<String, StreamCandidate>()
            for (c in sorted) {
                val existing = merged[c.quality]
                if (existing == null) {
                    merged[c.quality] = c
                } else {
                    merged[c.quality] = existing.copy(
                        mirrors = (existing.mirrors + c.mirrors).distinct(),
                        sizeBytes = if (existing.sizeBytes > 0L) existing.sizeBytes else c.sizeBytes,
                    )
                }
            }
            val finalStreams = merged.values.mapIndexed { idx, s -> s.copy(formatId = "dtk-native:$idx") }
            val plan = ParsedDouyinPlan(
                id = id,
                title = title,
                uploader = uploader,
                thumbnail = thumbnail,
                durationSec = durationSec,
                streams = finalStreams,
            )
            planCache["douyin:$id"] = plan
            planCache["https://www.douyin.com/video/$id"] = plan
            true
        }.getOrDefault(false)
    }

    fun normalizeNoWatermarkUrl(rawUrl: String): String {
        val s = rawUrl.trim()
        if (s.isEmpty()) return s
        return s
            .replace(Regex("/playwm/", RegexOption.IGNORE_CASE), "/play/")
            .replace(Regex("([?&])watermark=1(&|$)", RegexOption.IGNORE_CASE), "$1watermark=0$2")
    }

    private fun buildProxy(proxyUrl: String): Proxy {
        val p = proxyUrl.trim()
        if (p.isEmpty()) return Proxy.NO_PROXY
        return runCatching {
            val u = URL(p)
            val host = u.host
            val port = if (u.port > 0) u.port else if (u.protocol == "https") 443 else 80
            Proxy(Proxy.Type.HTTP, InetSocketAddress(host, port))
        }.getOrDefault(Proxy.NO_PROXY)
    }

    private fun openConnection(
        urlStr: String,
        headers: Map<String, String>,
        proxy: Proxy,
        connectTimeoutMs: Int = 12_000,
        readTimeoutMs: Int = 20_000,
    ): HttpURLConnection {
        val conn = (URL(urlStr).openConnection(proxy) as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "GET"
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        return conn
    }

    fun expandShortLink(
        rawUrl: String,
        proxyUrl: String = "",
        maxHops: Int = MAX_REDIRECTS,
        allowedDomains: Set<String> = DOUYIN_DOMAINS,
    ): Pair<String, String> {
        var current = extractFirstUrl(rawUrl) ?: error("Invalid Douyin URL")
        val proxy = buildProxy(proxyUrl)
        val visited = mutableSetOf<String>()

        for (hop in 0..maxHops) {
            val u = URL(current)
            require(u.protocol == "http" || u.protocol == "https") { "Disallowed scheme: ${u.protocol}" }
            require(isAllowedDomain(u.host, allowedDomains)) { "Disallowed host: ${u.host}" }

            val itemId = extractDouyinItemId(current)
            if (itemId != null) return current to itemId

            require(visited.add(current)) { "Redirect loop detected" }
            if (hop == maxHops) break

            val conn = openConnection(
                current,
                mapOf(
                    "User-Agent" to MOBILE_SAFARI_UA,
                    "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                ),
                proxy,
            )
            try {
                val code = conn.responseCode
                val loc = conn.getHeaderField("Location")
                if (code in 300..399 && !loc.isNullOrBlank()) {
                    current = URL(u, loc).toString()
                    continue
                }
                break
            } finally {
                conn.disconnect()
            }
        }
        val finalId = extractDouyinItemId(current) ?: error("Could not extract Douyin item ID")
        return current to finalId
    }

    private fun extractBalancedJson(src: String, startIdx: Int): String? {
        var depth = 0
        var inStr = false
        var esc = false
        for (i in startIdx until src.length) {
            val ch = src[i]
            if (inStr) {
                if (esc) esc = false
                else if (ch == '\\') esc = true
                else if (ch == '"') inStr = false
                continue
            }
            when (ch) {
                '"' -> inStr = true
                '{' -> depth++
                '}' -> {
                    depth--
                    if (depth == 0) return src.substring(startIdx, i + 1)
                }
            }
        }
        return null
    }

    private fun findAwemeJson(node: Any?, depth: Int = 0): JSONObject? {
        if (node == null || depth > 8) return null
        when (node) {
            is JSONObject -> {
                if (node.has("aweme_id") && (node.has("video") || node.has("images") || node.has("desc"))) {
                    return node
                }
                val itemList = node.optJSONArray("item_list")
                if (itemList != null && itemList.length() > 0) {
                    val first = itemList.optJSONObject(0)
                    if (first != null && first.has("aweme_id")) return first
                }
                val detail = node.optJSONObject("aweme_detail")
                if (detail != null && detail.has("aweme_id")) return detail

                val keys = node.keys()
                while (keys.hasNext()) {
                    val child = node.opt(keys.next())
                    val found = findAwemeJson(child, depth + 1)
                    if (found != null) return found
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    val found = findAwemeJson(node.opt(i), depth + 1)
                    if (found != null) return found
                }
            }
        }
        return null
    }

    private fun qualityLabel(height: Int, width: Int): String {
        val longEdge = maxOf(height, width)
        val shortEdge = if (minOf(height, width) > 0) minOf(height, width) else height
        return when {
            shortEdge >= 2160 || longEdge >= 3840 -> "4K"
            shortEdge >= 1440 || longEdge >= 2560 -> "2K"
            shortEdge >= 1080 || longEdge >= 1920 -> "1080p"
            shortEdge >= 720 || longEdge >= 1280 -> "720p"
            shortEdge >= 540 || longEdge >= 960 -> "540p"
            shortEdge >= 480 -> "480p"
            height > 0 -> "${height}p"
            else -> "原画"
        }
    }

    private fun urlList(obj: JSONObject?, normalizePlay: Boolean): List<String> {
        val arr = obj?.optJSONArray("url_list") ?: return emptyList()
        val seen = linkedSetOf<String>()
        for (i in 0 until arr.length()) {
            var s = arr.optString(i).trim()
            if (!s.startsWith("http://", true) && !s.startsWith("https://", true)) continue
            if (normalizePlay) s = normalizeNoWatermarkUrl(s)
            seen.add(s)
        }
        return seen.toList()
    }

    fun parseRouterDataJson(html: String, fallbackId: String = ""): ParsedDouyinPlan {
        var root: JSONObject? = null
        val routerMatch = Regex("""window\._ROUTER_DATA\s*=\s*""").find(html)
        if (routerMatch != null) {
            val braceIdx = html.indexOf('{', routerMatch.range.last + 1)
            if (braceIdx >= 0) {
                val jsonStr = extractBalancedJson(html, braceIdx)
                if (!jsonStr.isNullOrBlank()) root = JSONObject(jsonStr)
            }
        }
        if (root == null) {
            val renderMatch = Regex("""<script[^>]+id=["']RENDER_DATA["'][^>]*>([\s\S]*?)</script>""", RegexOption.IGNORE_CASE).find(html)
            if (renderMatch != null) {
                val body = renderMatch.groupValues[1].trim()
                val decoded = runCatching { URLDecoder.decode(body, "UTF-8") }.getOrDefault(body)
                root = JSONObject(decoded)
            }
        }
        root ?: error("Douyin page missing _ROUTER_DATA / RENDER_DATA")

        val statusCode = if (root.has("status_code")) root.optInt("status_code", 0) else 0
        if (statusCode in RISK_STATUS_CODES) error("Douyin risk control status_code:$statusCode")
        if (root.has("verify_center_decision_conf") && !root.isNull("verify_center_decision_conf")) {
            error("Douyin risk control verify_center")
        }

        val aweme = findAwemeJson(root) ?: error("Douyin aweme_detail not found")
        val id = aweme.optString("aweme_id").ifBlank { fallbackId }
        val desc = aweme.optString("desc").trim()
        val title = if (desc.isNotEmpty()) desc.take(120) else "douyin_$id"
        val authorObj = aweme.optJSONObject("author")
        val uploader = authorObj?.optString("nickname").orEmpty().ifBlank {
            authorObj?.optString("unique_id").orEmpty()
        }
        val video = aweme.optJSONObject("video") ?: error("Douyin post has no video stream")
        val durationRaw = video.optLong("duration", 0L)
        val durationSec = if (durationRaw > 1000L) durationRaw / 1000L else durationRaw
        val thumbnail = urlList(video.optJSONObject("cover"), false).firstOrNull()
            ?: urlList(video.optJSONObject("origin_cover"), false).firstOrNull()
            .orEmpty()

        val rawCandidates = mutableListOf<StreamCandidate>()
        val bitRates = video.optJSONArray("bit_rate")
        if (bitRates != null) {
            for (i in 0 until bitRates.length()) {
                val gear = bitRates.optJSONObject(i) ?: continue
                val addr = gear.optJSONObject("play_addr") ?: continue
                val mirrors = urlList(addr, true)
                if (mirrors.isEmpty()) continue
                val w = addr.optInt("width", video.optInt("width", 0))
                val h = addr.optInt("height", video.optInt("height", 0))
                rawCandidates += StreamCandidate(
                    formatId = "",
                    quality = qualityLabel(h, w),
                    width = w,
                    height = h,
                    bitrate = gear.optLong("bit_rate", 0L),
                    sizeBytes = addr.optLong("data_size", 0L),
                    mirrors = mirrors,
                )
            }
        }
        val playAddr = video.optJSONObject("play_addr")
        val playMirrors = urlList(playAddr, true)
        if (playMirrors.isNotEmpty()) {
            val w = playAddr?.optInt("width", video.optInt("width", 0)) ?: video.optInt("width", 0)
            val h = playAddr?.optInt("height", video.optInt("height", 0)) ?: video.optInt("height", 0)
            rawCandidates += StreamCandidate(
                formatId = "",
                quality = qualityLabel(h, w),
                width = w,
                height = h,
                bitrate = 0L,
                sizeBytes = playAddr?.optLong("data_size", 0L) ?: 0L,
                mirrors = playMirrors,
            )
        }
        require(rawCandidates.isNotEmpty()) { "Douyin video has no clean stream mirrors" }

        val sorted = rawCandidates.sortedWith(
            compareByDescending<StreamCandidate> { it.width * it.height }
                .thenByDescending { it.bitrate }
        )
        val merged = linkedMapOf<String, StreamCandidate>()
        for (c in sorted) {
            val existing = merged[c.quality]
            if (existing == null) {
                merged[c.quality] = c
            } else {
                val allMirrors = (existing.mirrors + c.mirrors).distinct()
                merged[c.quality] = existing.copy(
                    mirrors = allMirrors,
                    sizeBytes = if (existing.sizeBytes > 0L) existing.sizeBytes else c.sizeBytes,
                )
            }
        }
        val finalStreams = merged.values.mapIndexed { idx, s ->
            s.copy(formatId = "dtk-native:$idx")
        }
        return ParsedDouyinPlan(
            id = id,
            title = title,
            uploader = uploader,
            thumbnail = thumbnail,
            durationSec = durationSec,
            streams = finalStreams,
        )
    }

    private fun fetchPlan(rawUrl: String, proxyUrl: String): ParsedDouyinPlan {
        val clean = extractFirstUrl(rawUrl) ?: error("Invalid URL")
        planCache[clean]?.takeIf { System.currentTimeMillis() - it.cachedAtMs < CACHE_TTL_MS }?.let { return it }

        val (_, itemId) = expandShortLink(clean, proxyUrl)
        planCache["douyin:$itemId"]?.takeIf { System.currentTimeMillis() - it.cachedAtMs < CACHE_TTL_MS }?.let { return it }

        val shareUrl = "https://www.iesdouyin.com/share/video/$itemId/"
        val conn = openConnection(
            shareUrl,
            mapOf(
                "User-Agent" to MOBILE_SAFARI_UA,
                "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language" to "zh-CN,zh;q=0.9",
            ),
            buildProxy(proxyUrl),
        )
        val html = try {
            if (conn.responseCode >= 400) error("Douyin share page answered ${conn.responseCode}")
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }

        val plan = parseRouterDataJson(html, itemId)
        planCache["douyin:$itemId"] = plan
        planCache[clean] = plan
        return plan
    }

    fun parseDouyinInfo(rawUrl: String, proxyUrl: String): ParsedMediaInfo {
        val plan = fetchPlan(rawUrl, proxyUrl)
        val formats = plan.streams.map { s ->
            FormatOption(
                formatId = s.formatId,
                quality = s.quality,
                height = s.height,
                ext = "mp4",
                filesizeBytes = s.sizeBytes,
                filesizeLabel = SpeedSmoother.formatSize(s.sizeBytes),
                needsMerge = false,
                mediaType = MediaType.VIDEO,
            )
        }
        val totalSec = plan.durationSec.coerceAtLeast(0L)
        val durationLabel = if (totalSec >= 3600L) {
            "%d:%02d:%02d".format(totalSec / 3600L, (totalSec % 3600L) / 60L, totalSec % 60L)
        } else {
            "%d:%02d".format(totalSec / 60L, totalSec % 60L)
        }
        return ParsedMediaInfo(
            id = plan.id,
            url = rawUrl,
            title = plan.title,
            uploader = plan.uploader,
            thumbnail = plan.thumbnail,
            durationSec = totalSec,
            durationLabel = durationLabel,
            videoFormats = formats,
            audioFormats = listOf(
                FormatOption(
                    formatId = "bestaudio/best",
                    quality = "最佳音质",
                    height = 0,
                    ext = "mp3",
                    filesizeBytes = 0L,
                    filesizeLabel = "",
                    needsMerge = false,
                    mediaType = MediaType.AUDIO,
                )
            ),
        )
    }

    private fun parseContentRangeStart(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val m = Regex("""^bytes\s+(\d+)-(\d+)/(\d+|\*)$""", RegexOption.IGNORE_CASE).find(header.trim())
            ?: return null
        return m.groupValues[1].toLongOrNull()
    }

    private fun openMediaWithRedirects(
        initialUrl: String,
        referer: String,
        proxy: Proxy,
        allowedDomains: Set<String>?,
        extraHeaders: Map<String, String> = emptyMap(),
    ): Pair<HttpURLConnection, String> {
        var current = initialUrl
        for (hop in 0..MAX_REDIRECTS) {
            val u = URL(current)
            require(u.protocol == "http" || u.protocol == "https") { "Disallowed scheme: ${u.protocol}" }
            if (allowedDomains != null && allowedDomains.isNotEmpty()) {
                require(isAllowedDomain(u.host, allowedDomains)) { "Disallowed media host: ${u.host}" }
            } else {
                require(!isPrivateOrLoopbackHost(u.host)) { "Disallowed private media host: ${u.host}" }
            }
            val headers = mutableMapOf(
                "Accept" to "*/*",
                "Accept-Encoding" to "identity",
                "User-Agent" to DESKTOP_CHROME_UA,
            )
            if (referer.isNotEmpty()) headers["Referer"] = referer
            headers.putAll(extraHeaders)
            val conn = openConnection(current, headers, proxy, connectTimeoutMs = 15_000, readTimeoutMs = 30_000)
            val code = conn.responseCode
            val loc = conn.getHeaderField("Location")
            if (code in 300..399 && !loc.isNullOrBlank()) {
                conn.disconnect()
                if (hop == MAX_REDIRECTS) error("Stopped after $MAX_REDIRECTS redirects")
                current = URL(u, loc).toString()
                continue
            }
            return conn to current
        }
        error("Stopped after $MAX_REDIRECTS redirects")
    }

    suspend fun downloadFromMirrors(
        mirrors: List<String>,
        destFile: File,
        referer: String = DOUYIN_REFERER,
        proxyUrl: String = "",
        allowedDomains: Set<String>? = null,
        onProgress: ((downloaded: Long, total: Long) -> Unit)? = null,
    ): TransferResult {
        require(mirrors.isNotEmpty()) { "No media mirrors provided" }
        val proxy = buildProxy(proxyUrl)
        val partFile = File(destFile.parentFile, "${destFile.name}.part")
        var lastError: Throwable? = null

        for (mirror in mirrors.distinct()) {
            if (partFile.exists()) partFile.delete()
            val host = runCatching { URL(mirror).host }.getOrDefault("")
            try {
                val (conn, finalUrl) = openMediaWithRedirects(mirror, referer, proxy, allowedDomains)
                try {
                    val code = conn.responseCode
                    if (code != HttpURLConnection.HTTP_OK) error("$host answered $code")
                    val ct = conn.contentType.orEmpty().substringBefore(';').trim().lowercase()
                    if (!ct.startsWith("video/") && ct != "application/octet-stream") {
                        error("$host rejected MIME type: $ct")
                    }
                    val total = conn.contentLengthLong.takeIf { it > 0L } ?: 0L
                    if (total > MAX_VIDEO_BYTES) error("$host exceeds size ceiling: $total")
                    val etag = conn.getHeaderField("ETag")?.takeIf { it.isNotBlank() && !it.startsWith("W/") }
                    val validator = etag ?: conn.getHeaderField("Last-Modified").orEmpty()

                    val digest = MessageDigest.getInstance("SHA-256")
                    var written = 0L
                    var resumes = 0
                    val buf = ByteArray(32 * 1024)

                    FileOutputStream(partFile).use { fos ->
                        fun drainStream(c: HttpURLConnection) {
                            c.inputStream.use { input ->
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    written += n
                                    if (written > MAX_VIDEO_BYTES) error("Exceeded byte ceiling")
                                    digest.update(buf, 0, n)
                                    fos.write(buf, 0, n)
                                    onProgress?.invoke(written, total)
                                }
                            }
                        }

                        try {
                            drainStream(conn)
                        } catch (firstErr: Throwable) {
                            if (!(written > 0L && total > 0L && written < total)) throw firstErr
                        }

                        while (total > 0L && written < total && resumes < MAX_RESUMES) {
                            resumes++
                            var resumedConn: HttpURLConnection? = null
                            var lastResumeErr: Throwable? = null
                            for (attempt in 0..RESUME_WAITS_MS.size) {
                                try {
                                    val extra = mutableMapOf("Range" to "bytes=$written-")
                                    if (validator.isNotEmpty()) extra["If-Range"] = validator
                                    val (rc, _) = openMediaWithRedirects(finalUrl, referer, proxy, allowedDomains, extra)
                                    if (rc.responseCode == HttpURLConnection.HTTP_PARTIAL) {
                                        val start = parseContentRangeStart(rc.getHeaderField("Content-Range"))
                                        if (start == written) {
                                            resumedConn = rc
                                            break
                                        }
                                        rc.disconnect()
                                        error("Content-Range mismatch")
                                    }
                                    val rStatus = rc.responseCode
                                    rc.disconnect()
                                    if (rStatus >= 500 || rStatus == 429) {
                                        lastResumeErr = IllegalStateException("$host resume answered $rStatus")
                                    } else {
                                        error("$host refused Range resume ($rStatus)")
                                    }
                                } catch (e: Throwable) {
                                    lastResumeErr = e
                                    if (e.message?.contains("refused Range") == true || e.message?.contains("mismatch") == true) throw e
                                }
                                if (attempt < RESUME_WAITS_MS.size) delay(RESUME_WAITS_MS[attempt])
                            }
                            val active = resumedConn ?: throw (lastResumeErr ?: IllegalStateException("Range resume exhausted"))
                            try {
                                drainStream(active)
                            } finally {
                                active.disconnect()
                            }
                        }
                        fos.flush()
                    }

                    if (total > 0L && written < total) {
                        error("$host truncated transfer ($written/$total bytes)")
                    }
                    if (destFile.exists()) destFile.delete()
                    check(partFile.renameTo(destFile)) { "Failed to finalize ${destFile.name}" }
                    val sha = digest.digest().joinToString("") { "%02x".format(it) }
                    return TransferResult(destFile, written, sha, host, resumes)
                } finally {
                    conn.disconnect()
                }
            } catch (e: Throwable) {
                if (partFile.exists()) partFile.delete()
                lastError = e
            }
        }
        throw lastError ?: IllegalStateException("All Douyin mirrors failed")
    }

    suspend fun downloadTask(
        url: String,
        formatId: String,
        destFile: File,
        proxyUrl: String,
        onProgress: (progress: Float, speedBps: Long, etaLabel: String) -> Unit,
    ): TransferResult {
        val plan = fetchPlan(url, proxyUrl)
        val chosen = plan.streams.firstOrNull { it.formatId == formatId } ?: plan.streams.first()
        val smoother = SpeedSmoother()
        var lastTickMs = System.currentTimeMillis()
        var lastBytes = 0L
        return downloadFromMirrors(
            mirrors = chosen.mirrors,
            destFile = destFile,
            referer = DOUYIN_REFERER,
            proxyUrl = proxyUrl,
        ) { downloaded, total ->
            val now = System.currentTimeMillis()
            val dtMs = now - lastTickMs
            if (dtMs >= 250L || (total > 0L && downloaded >= total)) {
                val deltaBytes = (downloaded - lastBytes).coerceAtLeast(0L)
                val instantBps = if (dtMs > 0L) (deltaBytes * 1000L / dtMs) else 0L
                val smoothBps = smoother.record(instantBps)
                val pct = if (total > 0L) (downloaded * 100f / total).coerceIn(0f, 99.9f) else 0f
                val etaSec = if (total > downloaded && smoothBps > 0L) (total - downloaded) / smoothBps else 0L
                lastTickMs = now
                lastBytes = downloaded
                onProgress(pct, smoothBps, smoother.smoothEta(etaSec))
            }
        }
    }
}
