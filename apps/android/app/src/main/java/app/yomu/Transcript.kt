package app.yomu

import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import kotlinx.coroutines.flow.collectLatest

// Keep the original text (including the publisher's separator) for UTF-16 selections.
internal fun AnnotatedString.Builder.styleSpeaker(text: String, active: Boolean, accent: Color) {
    val end = text.indexOf('　')
    if (end in 1..75 && end < text.lastIndex) {
        addStyle(SpanStyle(fontWeight = FontWeight.Bold, color = if (active) accent else Color.Unspecified), 0, end)
    }
}

internal fun ReaderModel.following(a: Article) =
    a.episode?.starts != null && player.id == a.id && player.playing && !browsingTranscript

@Composable
internal fun FollowTranscript(m: ReaderModel, a: Article, rows: ArticleRows, scroll: LazyListState, cue: () -> Int) {
    LaunchedEffect(scroll) {
        scroll.interactionSource.interactions.collect {
            if (it is DragInteraction.Start) m.browsingTranscript = true
        }
    }
    LaunchedEffect(scroll) {
        snapshotFlow { if (m.following(a)) cue() else -1 }.collectLatest { index ->
            if (index !in a.paragraphs.indices) return@collectLatest
            val row = rows.rowFor(index)
            val layout = scroll.layoutInfo
            val height = layout.viewportSize.height
            val top = layout.visibleItemsInfo.firstOrNull { it.index == row }?.offset
            // Leave the transcript still while the next speaker is already easy to see.
            if (top != null && top in 0 until height * 2 / 5) return@collectLatest
            val inset = height / 8
            if (top != null) scroll.animateScrollToItem(row, -inset)
            else scroll.scrollToItem(row, -inset)
        }
    }
}

@Composable
internal fun ReturnToCue(m: ReaderModel, a: Article, modifier: Modifier) {
    if (!m.browsingTranscript || m.player.id != a.id || !m.player.playing) return
    FilledTonalButton(onClick = {
        m.update(m.reading.copy(selection = null))
        m.browsingTranscript = false
    }, modifier = modifier) {
        Icon(Glyph.AudioLines, null)
        Spacer(Modifier.width(Space.sm))
        Text("再生位置に戻る")
    }
}
