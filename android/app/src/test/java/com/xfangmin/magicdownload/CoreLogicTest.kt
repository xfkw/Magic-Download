package com.xfangmin.magicdownload

import com.xfangmin.magicdownload.data.AppLanguage
import com.xfangmin.magicdownload.data.AppTheme
import com.xfangmin.magicdownload.data.CookieFormatter
import com.xfangmin.magicdownload.data.PathSanitizer
import com.xfangmin.magicdownload.data.SubtitleMode
import com.xfangmin.magicdownload.data.TaskFilter
import com.xfangmin.magicdownload.data.TaskStatus
import com.xfangmin.magicdownload.engine.AppUpdater
import com.xfangmin.magicdownload.engine.CloudCookieSync
import com.xfangmin.magicdownload.engine.DownloadRepository
import com.xfangmin.magicdownload.engine.DouyinTikTokDirectEngine
import com.xfangmin.magicdownload.engine.ReleaseAsset
import com.xfangmin.magicdownload.engine.SpeedSmoother
import com.xfangmin.magicdownload.engine.YtDlpUpdater
import com.xfangmin.magicdownload.i18n.Strings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetSocketAddress
import java.net.Proxy

class CoreLogicTest {

    @Test
    fun `extractFirstHttpUrl extracts first valid url from share text`() {
        val shareText = "快来看这个视频 https://www.bilibili.com/video/BV1xx411c7mD?p=1 复制打开"
        assertEquals(
            "https://www.bilibili.com/video/BV1xx411c7mD?p=1",
            SpeedSmoother.extractFirstHttpUrl(shareText)
        )
        assertEquals(
            "http://youtu.be/dQw4w9WgXcQ",
            SpeedSmoother.extractFirstHttpUrl("Watch http://youtu.be/dQw4w9WgXcQ)")
        )
        assertEquals(null, SpeedSmoother.extractFirstHttpUrl("no links here"))
        assertEquals(null, SpeedSmoother.extractFirstHttpUrl(null))
    }

    @Test
    fun `parseClipSeconds handles numeric and hh-mm-ss formats`() {
        assertEquals(null, SpeedSmoother.parseClipSeconds(null))
        assertEquals(null, SpeedSmoother.parseClipSeconds("  "))
        assertEquals(45, SpeedSmoother.parseClipSeconds("45"))
        assertEquals(90, SpeedSmoother.parseClipSeconds("01:30"))
        assertEquals(3661, SpeedSmoother.parseClipSeconds("1:01:01"))
        assertEquals(null, SpeedSmoother.parseClipSeconds("invalid"))
        assertEquals(null, SpeedSmoother.parseClipSeconds("01:65"))
    }

    @Test
    fun `parseLineSpeedBps parses yt-dlp speed strings`() {
        assertEquals(
            (2.5 * 1024.0 * 1024.0).toLong(),
            SpeedSmoother.parseLineSpeedBps("[download] 32.1% of 100MiB at 2.50MB/s ETA 00:15")
        )
        assertEquals(512L * 1024L, SpeedSmoother.parseLineSpeedBps("[download] 10% of 5MiB at 512KiB/s ETA 00:10"))
        assertEquals(0L, SpeedSmoother.parseLineSpeedBps("initializing"))
    }

    @Test
    fun `speed smoother smooths throughput and formats eta`() {
        val smoother = SpeedSmoother()
        val first = smoother.record(1_000_000L, nowMs = 1_000L)
        val second = smoother.record(2_000_000L, nowMs = 2_000L)
        assertTrue(first > 0L)
        assertTrue(second > first)
        assertEquals("0:15", smoother.smoothEta(15L))
        assertEquals("1:02:03", SpeedSmoother.formatEtaSeconds(3723))
    }

    @Test
    fun `path sanitizer removes illegal characters and traversal segments`() {
        assertEquals("Creator_Demo_01_", PathSanitizer.sanitizeFolderName("Creator:Demo/01?"))
        assertEquals("", PathSanitizer.sanitizeFolderName("   ...  "))
        assertEquals(
            listOf("Video", "UP主合集"),
            PathSanitizer.sanitizeRelativeSubPath("Video\\../UP主合集/./Part:1")
        )
    }

    @Test
    fun `all 4 languages provide non-blank localization for all enums`() {
        for (lang in AppLanguage.entries) {
            val s = Strings.of(lang)
            assertTrue(s.appName.isNotBlank())
            for (theme in AppTheme.entries) {
                assertTrue(s.themeName(theme).isNotBlank())
            }
            for (sub in SubtitleMode.entries) {
                assertTrue(s.subtitleName(sub).isNotBlank())
            }
            for (filter in TaskFilter.entries) {
                assertTrue(s.filterName(filter).isNotBlank())
            }
            for (status in TaskStatus.entries) {
                assertTrue(s.statusName(status).isNotBlank())
            }
        }
    }

    @Test
    fun `cookie formatter parses cookie headers cleanly`() {
        val parsed = CookieFormatter.parseCookieHeader("SID=abc=123; __Secure-1PSID=token_xyz; ; invalidpart")
        assertEquals(2, parsed.size)
        assertEquals("SID" to "abc=123", parsed[0])
        assertEquals("__Secure-1PSID" to "token_xyz", parsed[1])
    }

    @Test
    fun `cookie formatter merges into valid 7-column netscape format and detects logins`() {
        val existing = """
            # Netscape HTTP Cookie File
            .bilibili.com	TRUE	/	TRUE	1900000000	SESSDATA	bili_secret_cookie
        """.trimIndent()
        val result = CookieFormatter.mergeCookieHeadersIntoNetscape(
            existingNetscape = existing,
            domainHeaders = listOf(
                ".youtube.com" to "VISITOR_INFO1_LIVE=v1; __Secure-3PSID=yt_psid_val",
                ".google.com" to "NID=123",
            ),
            nowSec = 1_700_000_000L,
        )
        assertEquals(3, result.addedCount)
        assertEquals(4, result.totalCount)
        assertTrue(result.hasYoutubeLogin)
        assertTrue(result.hasBiliLogin)
        val dataLines = result.netscapeText.lines().filter { it.isNotBlank() && !it.startsWith("#") }
        assertEquals(4, dataLines.size)
        for (line in dataLines) {
            assertEquals(7, line.split('\t').size)
        }
    }

    @Test
    fun `cloud cookie sync encrypts and decrypts round-trip and rejects wrong token`() {
        val token = "my-secret-aliyun-token-1234"
        val sample = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1900000000\t__Secure-1PSID\tabc_xyz\n"
        val env = CloudCookieSync.encryptPayload(sample, token)
        assertEquals(sample, CloudCookieSync.decryptPayload(env.iv, env.data, token))
        var failed = false
        try {
            CloudCookieSync.decryptPayload(env.iv, env.data, "wrong-token-123456")
        } catch (_: Throwable) {
            failed = true
        }
        assertTrue(failed)
    }

    @Test
    fun `cloud cookie sync matches deterministic Nodejs AES-256-GCM vector`() {
        val token = "test-token-123456"
        val expectedPlain = "# Netscape\n.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tabc"
        val nodeIv = "AAAAAAAAAAAAAAAA"
        val nodeData = "wtXtg1j7aEq5iVuHWgLYcLMKBN+DquuOd7N6hbR52Zh0eQbHM6EP16AsPTlBABjCN9mmFJ1I1gp4gnA7Tddpgxmuvsc7Qw=="

        assertEquals(expectedPlain, CloudCookieSync.decryptPayload(nodeIv, nodeData, token))

        val zeroIv = ByteArray(12) { 0 }
        val androidEnv = CloudCookieSync.encryptPayload(expectedPlain, token, zeroIv)
        assertEquals(nodeIv, androidEnv.iv)
        assertEquals(nodeData, androidEnv.data)
    }

    @Test
    fun `extractErrorSummary skips yt-dlp warnings and surfaces ERROR line`() {
        val sampleStderr = """
            WARNING: Your yt-dlp version (2025.11.12) is older than 90 days!
            WARNING: [youtube] Falling back to generic n function player
            ERROR: [youtube] fi0QOES514E: HTTP Error 403: Forbidden
        """.trimIndent()
        val summary = SpeedSmoother.extractErrorSummary(sampleStderr)
        assertEquals("[youtube] fi0QOES514E: HTTP Error 403: Forbidden", summary)
    }

    @Test
    fun `yt-dlp updater parses java proxy urls safely`() {
        assertNull(YtDlpUpdater.parseJavaProxy(""))
        val httpProxy = YtDlpUpdater.parseJavaProxy("http://172.16.1.2:7897")
        assertNotNull(httpProxy)
        assertEquals(Proxy.Type.HTTP, httpProxy!!.type())
        assertEquals(7897, (httpProxy.address() as InetSocketAddress).port)

        val socksProxy = YtDlpUpdater.parseJavaProxy("socks5://127.0.0.1:1080")
        assertNotNull(socksProxy)
        assertEquals(Proxy.Type.SOCKS, socksProxy!!.type())
        assertEquals(1080, (socksProxy.address() as InetSocketAddress).port)
    }

    @Test
    fun `yt-dlp updater validates binary header and parses version output`() {
        assertTrue(YtDlpUpdater.isValidYtDlpBinaryHeader("#!/usr/bin/env python3".toByteArray()))
        assertTrue(YtDlpUpdater.isValidYtDlpBinaryHeader(byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x14)))
        assertFalse(YtDlpUpdater.isValidYtDlpBinaryHeader("<!DOCTYPE html>".toByteArray()))
        assertEquals("2026.12.06", YtDlpUpdater.parseVersionOutput("2026.12.06\n"))
        assertEquals("2025.11.12", YtDlpUpdater.parseVersionOutput("yt-dlp 2025.11.12"))
    }

    @Test
    fun `app updater compares semantic versions accurately`() {
        assertTrue(AppUpdater.compareVersions("v1.49", "v1.48") > 0)
        assertTrue(AppUpdater.compareVersions("v1.50.0", "1.49") > 0)
        assertEquals(0, AppUpdater.compareVersions("v1.49", "1.49"))
        assertTrue(AppUpdater.compareVersions("v1.48", "v1.49") < 0)
    }

    @Test
    fun `app updater selects safest apk asset for phone and x86_64 emulator`() {
        val assets = listOf(
            ReleaseAsset("Magic-Download-Windows-v1.49-Setup.exe", 173_000_000L, "https://example.com/win.exe"),
            ReleaseAsset("Magic-Download-Android-v1.49-arm64.apk", 71_000_000L, "https://example.com/arm64.apk"),
            ReleaseAsset("Magic-Download-Android-v1.49-universal.apk", 232_000_000L, "https://example.com/univ.apk"),
        )
        assertEquals(
            "Magic-Download-Android-v1.49-arm64.apk",
            AppUpdater.pickBestApkAsset(assets, arrayOf("arm64-v8a", "armeabi-v7a"))?.name
        )
        assertEquals(
            "Magic-Download-Android-v1.49-universal.apk",
            AppUpdater.pickBestApkAsset(assets, arrayOf("x86_64", "arm64-v8a"))?.name
        )
        assertEquals(
            "Magic-Download-Android-v1.49-universal.apk",
            AppUpdater.pickBestApkAsset(assets, arrayOf("armeabi-v7a"))?.name
        )
    }

    @Test
    fun `app updater validates zip apk magic bytes`() {
        assertTrue(AppUpdater.isValidApkHeader(byteArrayOf(0x50, 0x4B, 0x03, 0x04, 0x14)))
        assertFalse(AppUpdater.isValidApkHeader(byteArrayOf(0x4D, 0x5A, 0x90.toByte(), 0x00)))
        assertFalse(AppUpdater.isValidApkHeader(byteArrayOf(0x50, 0x4B)))
    }

    @Test
    fun `download repository computes tiered backoff delays and classifies transient errors`() {
        assertEquals(1_000L, DownloadRepository.backoffDelayMs(0))
        assertEquals(2_000L, DownloadRepository.backoffDelayMs(1))
        assertEquals(5_000L, DownloadRepository.backoffDelayMs(2))
        assertEquals(5_000L, DownloadRepository.backoffDelayMs(5))
        assertTrue(DownloadRepository.isTransientNetworkError("HTTP Error 429: Too Many Requests"))
        assertTrue(DownloadRepository.isTransientNetworkError("Read timed out"))
        assertFalse(DownloadRepository.isTransientNetworkError("Video unavailable"))
    }

    @Test
    fun `douyin direct engine validates urls extracts ids and normalizes playwm`() {
        assertTrue(DouyinTikTokDirectEngine.isDouyinUrl("复制打开抖音 https://v.douyin.com/abc123XY/"))
        assertFalse(DouyinTikTokDirectEngine.isDouyinUrl("https://www.youtube.com/watch?v=abc"))
        assertEquals(
            "7388123456789012345",
            DouyinTikTokDirectEngine.extractDouyinItemId("https://www.douyin.com/video/7388123456789012345")
        )
        assertEquals(
            "7388123456789012346",
            DouyinTikTokDirectEngine.extractDouyinItemId("https://www.iesdouyin.com/share/note/7388123456789012346/?region=CN")
        )
        assertEquals(
            "https://aweme.snssdk.com/aweme/v1/play/?video_id=v1&watermark=0",
            DouyinTikTokDirectEngine.normalizeNoWatermarkUrl("https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v1&watermark=1")
        )
        assertTrue(DouyinTikTokDirectEngine.isAllowedDomain("v3-web.douyinvod.com", DouyinTikTokDirectEngine.MEDIA_CDN_DOMAINS))
        assertFalse(DouyinTikTokDirectEngine.isAllowedDomain("evil.example.org", DouyinTikTokDirectEngine.MEDIA_CDN_DOMAINS))
    }

    @Test
    fun `douyin direct engine parses router data and selects clean mirrors`() {
        val html = """
            <html><script>window._ROUTER_DATA = {
              "loaderData": {
                "video_(id)/page": {
                  "videoInfoRes": {
                    "item_list": [{
                      "aweme_id": "7388000111222333444",
                      "desc": "测试抖音无水印解析",
                      "author": {"nickname": "测试作者"},
                      "video": {
                        "width": 1080,
                        "height": 1920,
                        "duration": 15200,
                        "play_addr": {"width": 720, "height": 1280, "data_size": 1000, "url_list": ["https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v1&watermark=1"]},
                        "bit_rate": [{
                          "bit_rate": 2200000,
                          "play_addr": {"width": 1080, "height": 1920, "data_size": 2000, "url_list": ["https://v3-web.douyinvod.com/1080p.mp4"]}
                        }]
                      }
                    }]
                  }
                }
              }
            };</script></html>
        """.trimIndent()
        val plan = DouyinTikTokDirectEngine.parseRouterDataJson(html)
        assertEquals("7388000111222333444", plan.id)
        assertEquals("1080p", plan.streams.first().quality)
        assertEquals("dtk-native:0", plan.streams.first().formatId)
        assertEquals("https://v3-web.douyinvod.com/1080p.mp4", plan.streams.first().mirrors.first())
        assertEquals(
            "https://aweme.snssdk.com/aweme/v1/play/?video_id=v1&watermark=0",
            plan.streams[1].mirrors.first()
        )
    }

    @Test
    fun `douyin direct engine blocks private hosts and canonicalizes modal_id fallback`() {
        assertTrue(DouyinTikTokDirectEngine.isPrivateOrLoopbackHost("127.0.0.1"))
        assertTrue(DouyinTikTokDirectEngine.isPrivateOrLoopbackHost("192.168.1.1"))
        assertTrue(DouyinTikTokDirectEngine.isPrivateOrLoopbackHost("10.0.0.2"))
        assertTrue(DouyinTikTokDirectEngine.isPrivateOrLoopbackHost("localhost"))
        assertFalse(DouyinTikTokDirectEngine.isPrivateOrLoopbackHost("tlhzpf7css3qz.v1d.pkoplink.com"))
        assertEquals(
            "https://www.douyin.com/video/7706109260941233418",
            DouyinTikTokDirectEngine.canonicalizeFallbackUrl("https://www.douyin.com/jingxuan?modal_id=7706109260941233418")
        )
    }

    @Test
    fun `app updater parses atom feed and jsdelivr package json versions`() {
        val atom = """<feed><entry><link href="https://github.com/xfkw/Magic-Download/releases/tag/v1.52"/></entry></feed>"""
        assertEquals("v1.52", AppUpdater.parseAtomLatestTag(atom))
        assertEquals("v1.52", AppUpdater.parsePackageJsonVersion("""{"version":"1.52.0","displayVersion":"1.52"}"""))
        assertEquals("v1.52.0", AppUpdater.parsePackageJsonVersion("""{"version":"1.52.0"}"""))
        assertNull(AppUpdater.parseAtomLatestTag("<feed/>"))
    }

    @Test
    fun `speed smoother extracts all deduplicated http urls from mixed text`() {
        val mixed = """
            视频1 https://v.douyin.com/abc123/ 很好看
            视频2：https://www.youtube.com/watch?v=dQw4w9WgXcQ，重复 https://v.douyin.com/abc123/
        """.trimIndent()
        val urls = SpeedSmoother.extractAllHttpUrls(mixed)
        assertEquals(2, urls.size)
        assertEquals("https://v.douyin.com/abc123/", urls[0])
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", urls[1])
    }

    @Test
    fun `douyin direct engine extracts sec_uid and primes raw aweme cache`() {
        val sec = "MS4wLjABAAAAcZYTN1Lh6-Vuh7NAI8or05X5B_rV5PkmUqVVZjQqtWs"
        assertEquals(sec, DouyinTikTokDirectEngine.extractDouyinSecUid("https://www.iesdouyin.com/share/user/$sec?from_ssr=1"))
        assertEquals(sec, DouyinTikTokDirectEngine.extractDouyinSecUid("https://www.douyin.com/user/$sec"))
        assertNull(DouyinTikTokDirectEngine.extractDouyinSecUid("https://www.douyin.com/video/7388123456789012345"))

        val aweme = org.json.JSONObject(
            """{"aweme_id":"7720000000000000001","desc":"缓存预热测试","author":{"nickname":"测试"},"video":{"width":1080,"height":1920,"duration":10000,"play_addr":{"width":1080,"height":1920,"url_list":["https://v3-web.douyinvod.com/test.mp4"]}}}"""
        )
        assertTrue(DouyinTikTokDirectEngine.primeFromRawAweme(aweme))
    }
}
