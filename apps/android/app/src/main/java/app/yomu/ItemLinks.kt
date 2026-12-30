package app.yomu

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext

private val privateKey = Regex("token|password|signature|secret|^key$|^auth|^x-amz-", RegexOption.IGNORE_CASE)

internal fun shareLink(page: String, audio: String?): String? {
    val url = originalUrl(page.ifBlank { audio ?: return null }) ?: return null
    if (url.queryParameterNames.any(privateKey::containsMatchIn) || (page.isBlank() && url.query != null)) return null
    return url.toString()
}

@Composable
internal fun ShareAction(m: ReaderModel, article: Article) {
    val link = shareLink(article.url, article.episode?.audio) ?: return
    val context = LocalContext.current
    Action(Glyph.Share2, "URL を共有") {
        val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
        try {
            context.startActivity(Intent.createChooser(share, null))
        } catch (_: ActivityNotFoundException) {
            m.notice = "共有できるアプリがありません"
        }
    }
}

@Composable
internal fun FeedAction(m: ReaderModel, article: Article, dismiss: () -> Unit) {
    if (m.data.sources.none { it.id == article.sourceId && it.single && !it.blocked }) return
    DropdownMenuItem(text = { Text(if (article.episode != null) "この番組を購読" else "このサイトを購読") },
        leadingIcon = { Icon(Glyph.Rss, null) },
        onClick = { dismiss(); m.startSubscribe(article = article) })
}
