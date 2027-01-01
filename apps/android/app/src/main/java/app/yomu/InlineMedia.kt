package app.yomu

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage

// Header is row zero. Positions and highlights always refer to text, even
// when several gallery images or transcripts come before a single paragraph.
internal class ArticleRows(article: Article, images: Boolean) {
    private val inserts = mutableMapOf<Int, Int>()
    private val paragraphs = IntArray(article.paragraphs.size)
    private val slots = mutableMapOf<Int, Int>()
    val size: Int
    val hasPhotos: Boolean

    init {
        val groups = article.inserts.withIndex().filter { images || it.value.kind != "photo" }
            .groupBy { it.value.before }
        hasPhotos = article.inserts.any { it.kind == "photo" }
        var row = 0
        for (i in 0..paragraphs.size) {
            groups[i]?.forEach { inserts[++row] = it.index }
            if (i < paragraphs.size) {
                paragraphs[i] = ++row
                slots[row] = i
            }
        }
        size = row
    }

    fun rowFor(paragraph: Int) = paragraphs.getOrNull(paragraph) ?: 0
    fun paragraphAt(row: Int) = if (row == 0) -1 else slots[row]
    fun insertAt(row: Int) = inserts[row]
}

private val timestamp = Regex("""^(?:(?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s)""")

@Composable
internal fun ReaderPhoto(
    m: ReaderModel,
    path: String,
    label: String?,
    modifier: Modifier,
    scale: ContentScale = ContentScale.Fit,
) {
    // Dropping the error restarts Coil without remounting successful photos or the article.
    var failed by remember(path, m.deviceId, m.imageRetry) { mutableStateOf(false) }
    val request = remember(path, m.deviceId) { m.image(path) }
    Box(modifier.clip(RoundedCornerShape(Radius.row)).background(colors.surfaceContainer),
        contentAlignment = Alignment.Center) {
        if (failed) {
            Row(Modifier.fillMaxSize().clickable(role = androidx.compose.ui.semantics.Role.Button) { failed = false }
                .padding(Space.sm), horizontalArrangement = Arrangement.spacedBy(Space.sm, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Glyph.RefreshCw, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                Note("画像を再読み込み")
            }
        } else {
            AsyncImage(request, label, imageLoader = m.images, modifier = Modifier.fillMaxSize(),
                contentScale = scale, onError = { failed = true })
        }
    }
}

@Composable
internal fun InlineMedia(m: ReaderModel, a: Article, index: Int) {
    val item = a.inserts[index]
    val path = "inline/${a.revision}/$index/${a.id}"
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.xl, vertical = Space.sm)) {
        if (item.kind == "photo") {
            ReaderPhoto(m, path, item.label, Modifier.fillMaxWidth().aspectRatio(1.6f))
            if (item.caption.isNotBlank() || item.label.isNotBlank()) {
                Spacer(Modifier.height(Space.tight))
                Note(item.caption.ifBlank { item.label })
            }
        } else {
            val open = m.expandedInserts[index] == true
            val transcript = item.kind == "transcript"
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                .semantics { stateDescription = if (open) "展開中" else "折りたたみ中" }
                .clickable { m.expandedInserts[index] = !open }.padding(vertical = Space.sm),
                horizontalArrangement = Arrangement.spacedBy(Space.md), verticalAlignment = Alignment.CenterVertically) {
                if (transcript) Icon(Glyph.Captions, null, tint = colors.onSurfaceVariant)
                Column(Modifier.weight(1f)) {
                    Text(if (transcript) "字幕" else item.label.ifBlank { "詳細" }, style = MaterialTheme.typography.titleSmall)
                    if (transcript && item.label.isNotBlank()) Note(item.label)
                }
                Icon(if (open) Glyph.ChevronUp else Glyph.ChevronDown, null)
            }
            if (open) SelectionContainer {
                Column(Modifier.padding(bottom = Space.md), verticalArrangement = Arrangement.spacedBy(Space.sm)) {
                    item.lines.forEach { line ->
                        val time = if (transcript) timestamp.find(line)?.value else null
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.md)) {
                            if (time != null) Text(time, fontFamily = FontFamily.Monospace, color = colors.onSurfaceVariant,
                                fontSize = ReaderType.meta, lineHeight = 23.sp, modifier = Modifier.widthIn(min = 48.dp))
                            Text(line.drop(time?.length ?: 0).trimStart(), fontSize = ReaderType.summary, lineHeight = 23.sp)
                        }
                    }
                }
            }
            HorizontalDivider()
        }
    }
}
