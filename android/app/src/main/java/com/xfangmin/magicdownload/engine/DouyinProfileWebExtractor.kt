package com.xfangmin.magicdownload.engine

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.xfangmin.magicdownload.data.BatchEntry
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Hidden WebView extractor for Douyin user profile posts (/aweme/v1/web/aweme/post/).
 * Injects a fetch/XHR tee so real browser-signed post responses are captured cleanly
 * and primed into DouyinTikTokDirectEngine's in-memory cache.
 */
object DouyinProfileWebExtractor {
    private const val DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    private const val HOOK_JS = """
        (function() {
          if (window.__ddDyHooked) return;
          window.__ddDyHooked = true;
          var MATCH = '/aweme/v1/web/aweme/post/';
          function send(txt) {
            if (!txt || typeof txt !== 'string') return;
            try { if (window.AndroidBridge && window.AndroidBridge.onPostsJson) window.AndroidBridge.onPostsJson(txt); } catch (e) {}
          }
          var origFetch = window.fetch;
          if (typeof origFetch === 'function') {
            window.fetch = function() {
              var args = arguments;
              var url = String((args[0] && args[0].url) || args[0] || '');
              var p = origFetch.apply(this, args);
              if (url.indexOf(MATCH) >= 0) {
                p.then(function(res) {
                  try { res.clone().text().then(send).catch(function(){}); } catch (e) {}
                }).catch(function(){});
              }
              return p;
            };
          }
          var origOpen = XMLHttpRequest.prototype.open;
          var origSend = XMLHttpRequest.prototype.send;
          XMLHttpRequest.prototype.open = function(m, u) {
            try { this.__ddDyUrl = String(u || ''); } catch (e) {}
            return origOpen.apply(this, arguments);
          };
          XMLHttpRequest.prototype.send = function() {
            if (this.__ddDyUrl && this.__ddDyUrl.indexOf(MATCH) >= 0) {
              this.addEventListener('load', function() {
                try { if (this.responseText) send(this.responseText); } catch (e) {}
              });
            }
            return origSend.apply(this, arguments);
          };
        })();
    """

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    suspend fun extract(
        context: Context,
        secUid: String,
        limit: Int = 50,
    ): Pair<String, List<BatchEntry>> {
        val safeLimit = limit.coerceIn(1, 150)
        val collected = ConcurrentHashMap<String, BatchEntry>()
        val authorRef = AtomicReference("")
        val hasMoreRef = AtomicBoolean(true)
        val apiHits = AtomicInteger(0)
        val pageReady = CompletableDeferred<Unit>()
        var webView: WebView? = null

        val bridge = object {
            @JavascriptInterface
            fun onPostsJson(jsonText: String) {
                runCatching {
                    val obj = JSONObject(jsonText)
                    apiHits.incrementAndGet()
                    if (obj.has("has_more")) {
                        val hm = obj.opt("has_more")
                        hasMoreRef.set(hm == 1 || hm == true || hm?.toString() == "1" || hm?.toString() == "true")
                    }
                    val arr = obj.optJSONArray("aweme_list") ?: return
                    for (i in 0 until arr.length()) {
                        if (collected.size >= safeLimit) break
                        val item = arr.optJSONObject(i) ?: continue
                        val id = item.optString("aweme_id").trim()
                        if (id.isEmpty() || collected.containsKey(id)) continue
                        val author = item.optJSONObject("author")?.optString("nickname").orEmpty()
                        if (author.isNotEmpty() && authorRef.get().isEmpty()) {
                            authorRef.set(author)
                        }
                        val desc = item.optString("desc").trim().ifEmpty { "douyin_$id" }
                        val video = item.optJSONObject("video")
                        val durRaw = video?.optLong("duration", 0L) ?: 0L
                        val durSec = if (durRaw > 1000L) durRaw / 1000L else durRaw
                        val cover = video?.optJSONObject("cover")?.optJSONArray("url_list")?.optString(0).orEmpty()
                        DouyinTikTokDirectEngine.primeFromRawAweme(item)
                        collected[id] = BatchEntry(
                            id = id,
                            title = desc,
                            url = "https://www.douyin.com/video/$id",
                            author = author.ifEmpty { authorRef.get() },
                            durationSec = durSec,
                            thumbnail = cover,
                        )
                    }
                }
            }
        }

        try {
            withContext(Dispatchers.Main) {
                val wv = WebView(context.applicationContext)
                webView = wv
                wv.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    mediaPlaybackRequiresUserGesture = true
                    cacheMode = WebSettings.LOAD_DEFAULT
                    userAgentString = DESKTOP_UA
                    mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                }
                wv.addJavascriptInterface(bridge, "AndroidBridge")
                wv.webViewClient = object : WebViewClient() {
                    override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                        view?.evaluateJavascript(HOOK_JS, null)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        view?.evaluateJavascript(HOOK_JS, null)
                        if (!pageReady.isCompleted) pageReady.complete(Unit)
                    }

                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        return false
                    }
                }
                wv.loadUrl("https://www.douyin.com/user/$secUid")
            }

            // Wait up to 22s collecting pages via gentle scroll
            val startMs = System.currentTimeMillis()
            var idleTicks = 0
            var prevSize = 0
            while (System.currentTimeMillis() - startMs < 22_000L) {
                delay(1_400L)
                val sz = collected.size
                if (sz >= safeLimit) break
                if (apiHits.get() >= 1 && !hasMoreRef.get() && sz > 0) break
                if (sz == prevSize) idleTicks++ else {
                    idleTicks = 0
                    prevSize = sz
                }
                if (apiHits.get() >= 1 && idleTicks >= 4) break
                if (apiHits.get() == 0 && idleTicks >= 7) break
                withContext(Dispatchers.Main) {
                    webView?.evaluateJavascript(HOOK_JS + "\nwindow.scrollBy(0, 1500);", null)
                }
            }

            val entries = collected.values.take(safeLimit)
            return authorRef.get() to entries
        } finally {
            val wv = webView
            if (wv != null) {
                Handler(Looper.getMainLooper()).post {
                    runCatching {
                        wv.stopLoading()
                        wv.removeJavascriptInterface("AndroidBridge")
                        wv.destroy()
                    }
                }
            }
        }
    }
}
