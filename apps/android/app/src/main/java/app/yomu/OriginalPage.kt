package app.yomu

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal fun originalUrl(raw: String) = raw.toHttpUrlOrNull()?.takeIf {
    it.username.isEmpty() && it.password.isEmpty()
}

internal fun HttpUrl.allows(raw: String): Boolean {
    val target = originalUrl(raw) ?: return false
    return target.scheme == scheme && target.host == host && target.port == port
}

internal fun externalPage(context: Context, url: HttpUrl, m: ReaderModel) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toString().toUri())) }
        .onFailure { m.notice = "ブラウザーが見つかりません" }
}

// This view loads the publisher directly, with no yomu HTTP client, cookies
// from the library session, native message bridge or local file access.
@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun OriginalPage(title: String, url: HttpUrl, m: ReaderModel, close: () -> Unit) {
    val context = LocalContext.current
    var attempt by remember(url) { mutableIntStateOf(0) }
    var failed by remember(url, attempt) { mutableStateOf(false) }
    var loading by remember(url, attempt) { mutableStateOf(true) }
    val page = remember(url, attempt) {
        runCatching { WebView(context) }.getOrNull()
    }
    BackHandler { if (page?.canGoBack() == true && !failed) page.goBack() else close() }
    Column(Modifier.fillMaxSize()) {
        Header(title, close) {
            Action(Icons.AutoMirrored.Outlined.MenuBook, "リーダーに戻る", onClick = close)
            Action(Icons.AutoMirrored.Outlined.OpenInNew, "ブラウザーで開く") { externalPage(context, url, m) }
        }
        Box(Modifier.fillMaxWidth().height(2.dp)) {
            if (loading && !failed && page != null) LinearProgressIndicator(Modifier.fillMaxSize())
            else HorizontalDivider()
        }
        if (failed || page == null) {
            Column(Modifier.fillMaxSize().padding(Space.xl), verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text("元のページを表示できません")
                TextButton({ attempt++ }) { Text("再読み込み") }
                TextButton({ externalPage(context, url, m) }) { Text("ブラウザーで開く") }
            }
        } else key(url, attempt) {
            AndroidView(modifier = Modifier.fillMaxSize(), factory = {
                page.apply {
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            if (!request.isForMainFrame || url.allows(request.url.toString())) return false
                            if (request.hasGesture()) m.notice = "別のサイトへ移動するにはブラウザーで開いてください"
                            else failed = true
                            return true
                        }

                        override fun onPageStarted(view: WebView, address: String, icon: android.graphics.Bitmap?) {
                            loading = true
                            if (!url.allows(address)) { view.stopLoading(); failed = true }
                        }

                        override fun onPageFinished(view: WebView, address: String) { loading = false }
                        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                            if (request.isForMainFrame) failed = true
                        }
                    }
                    loadUrl(url.toString())
                }
            }, onRelease = {
                it.stopLoading()
                it.webViewClient = WebViewClient()
                it.destroy()
            })
        }
    }
}
