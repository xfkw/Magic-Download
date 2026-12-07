package com.xfangmin.magicdownload.ui

import android.annotation.SuppressLint
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.xfangmin.magicdownload.data.AppLanguage
import com.xfangmin.magicdownload.ui.theme.LocalMagicPalette

enum class CookieSite(
    val labelZh: String,
    val labelEn: String,
    val startUrl: String,
    val queryUrls: List<Pair<String, String>>,
) {
    YOUTUBE(
        labelZh = "登录 YouTube",
        labelEn = "YouTube Sign-In",
        startUrl = "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F",
        queryUrls = listOf(
            ".youtube.com" to "https://www.youtube.com",
            ".youtube.com" to "https://m.youtube.com",
            ".youtube.com" to "https://youtube.com",
            ".youtube.com" to "https://music.youtube.com",
            ".google.com" to "https://accounts.google.com",
        ),
    ),
    BILIBILI(
        labelZh = "登录 B站",
        labelEn = "Bilibili Sign-In",
        startUrl = "https://passport.bilibili.com/h5-app/passport/login",
        queryUrls = listOf(
            ".bilibili.com" to "https://www.bilibili.com",
            ".bilibili.com" to "https://m.bilibili.com",
            ".bilibili.com" to "https://api.bilibili.com",
        ),
    );

    fun titleFor(language: AppLanguage): String = when (language) {
        AppLanguage.ZH_CN -> labelZh
        else -> labelEn
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun CookieLoginDialog(
    site: CookieSite,
    language: AppLanguage,
    onDismiss: () -> Unit,
    onCaptured: (CookieSite, List<Pair<String, String>>) -> Unit,
) {
    val pal = LocalMagicPalette.current
    var progress by remember { mutableIntStateOf(0) }
    var currentUrl by remember { mutableStateOf(site.startUrl) }

    val saveBtnLabel = when (language) {
        AppLanguage.ZH_CN -> "完成并保存"
        AppLanguage.JA -> "保存"
        AppLanguage.KO -> "저장"
        AppLanguage.EN -> "Save Cookies"
    }
    val hintText = when (language) {
        AppLanguage.ZH_CN -> "请在此页面完成账号登录后，点击右上角「完成并保存」即可自动同步 Cookies"
        AppLanguage.JA -> "ログイン後、右上の「保存」を押して Cookies を反映してください"
        AppLanguage.KO -> "로그인 완료 후 오른쪽 상단의 '저장'을 눌러 Cookies를 적용하세요"
        AppLanguage.EN -> "Sign in below, then tap Save Cookies in the top right."
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = pal.bgStart,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding(),
            ) {
                Surface(color = pal.glassCard) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        IconButton(onClick = onDismiss) {
                            Icon(Icons.Rounded.Close, contentDescription = "Close", tint = pal.textPrimary)
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = site.titleFor(language),
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = pal.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = currentUrl,
                                fontSize = 10.5.sp,
                                color = pal.textMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Button(
                            onClick = {
                                val cm = CookieManager.getInstance()
                                cm.flush()
                                val collected = site.queryUrls.map { (domain, url) ->
                                    domain to (cm.getCookie(url) ?: "")
                                }
                                onCaptured(site, collected)
                            },
                        ) {
                            Text(saveBtnLabel, fontSize = 12.5.sp)
                        }
                    }
                }

                Text(
                    text = hintText,
                    fontSize = 11.5.sp,
                    color = pal.textMuted,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )

                if (progress in 1..99) {
                    LinearProgressIndicator(
                        progress = { progress / 100f },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                AndroidView(
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    factory = { ctx ->
                        WebView(ctx).apply {
                            val cm = CookieManager.getInstance()
                            cm.setAcceptCookie(true)
                            cm.setAcceptThirdPartyCookies(this, true)
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.databaseEnabled = true
                            settings.useWideViewPort = true
                            settings.loadWithOverviewMode = true
                            settings.userAgentString = settings.userAgentString
                                .replace("; wv)", ")")
                                .replace("Version/4.0 ", "")
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                ): Boolean = false

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    if (!url.isNullOrBlank()) currentUrl = url
                                    CookieManager.getInstance().flush()
                                }
                            }
                            webChromeClient = object : android.webkit.WebChromeClient() {
                                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                    progress = newProgress
                                }
                            }
                            loadUrl(site.startUrl)
                        }
                    },
                )
            }
        }
    }
}
