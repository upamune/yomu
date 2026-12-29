package app.yomu

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Composable
internal fun TranslationStatus(m: ReaderModel, total: Int, parallel: Boolean) {
    val state = m.translation
    val index = state.single
    val done = if (index == null) state.lines.size else if (index in state.lines) 1 else 0
    val count = if (index == null) total else 1
    val label = when (state.phase) {
        TranslationPhase.Loading -> "翻訳中"
        TranslationPhase.Connecting -> "再接続中"
        TranslationPhase.Failed -> "翻訳を中断"
        TranslationPhase.Paused -> "一時停止"
        TranslationPhase.Idle -> "翻訳済み"
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).background(colors.surfaceContainer)
        .padding(start = Space.lg, end = Space.xs), verticalAlignment = Alignment.CenterVertically) {
        if (state.loading) {
            CircularProgressIndicator(Modifier.size(15.dp), strokeWidth = 2.dp)
            Spacer(Modifier.width(Space.sm))
        }
        val detail = if (index == null) "$done / $count 段落" else "第 ${index + 1} 段落"
        Text("$label  $detail", Modifier.weight(1f), fontSize = ReaderType.meta,
            color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium)
        if (state.loading) Action(Icons.Outlined.Pause, "翻訳を一時停止", enabled = m.reading.translation?.id != null, onClick = m::pauseTranslation)
        else if (done < count) TextButton({ m.translate(if (index != null) 't' else state.mode, resume = true) }) {
            Text(if (state.phase == TranslationPhase.Failed) "再試行" else "再開")
        }
        Action(Icons.Outlined.Close, "原文に戻す") { m.translate('1') }
    }
    Box(Modifier.fillMaxWidth().height(2.dp).background(colors.outlineVariant)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth((done.toFloat() / count.coerceAtLeast(1)).coerceIn(0f, 1f))
            .background(colors.primary))
    }
    if (parallel) Row(Modifier.widthIn(max = 1080.dp).fillMaxWidth().padding(horizontal = Space.xl, vertical = Space.sm),
        horizontalArrangement = Arrangement.spacedBy(Space.lg)) {
        Text("原文", Modifier.weight(1f), fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
        Text("日本語訳", Modifier.weight(1f).padding(start = Space.md), fontSize = ReaderType.meta,
            color = colors.primary, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun TranslationPair(index: Int, state: TranslatedText, parallel: Boolean, top: Dp,
    body: @Composable (translation: String?, primary: Boolean) -> Unit) {
    val pair = state.mode == '2' || state.single == index
    val translation = state.lines[index]
    val waiting = state.loading && translation == null
    val modifier = Modifier.fillMaxWidth().padding(horizontal = Space.xl).padding(top = top, bottom = if (top > 0.dp) Space.sm else Space.lg)
    if (parallel && pair) {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(Space.lg)) {
            Box(Modifier.weight(1f)) { body(null, true) }
            TranslationBlock(translation, waiting, Modifier.weight(1f)) { body(it, false) }
        }
    } else Column(modifier, verticalArrangement = Arrangement.spacedBy(Space.sm)) {
        if (state.mode == '3' && translation == null) {
            Text(if (waiting) "原文 · 翻訳待ち" else "原文 · 未翻訳", fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
        }
        body(translation.takeIf { state.mode == '3' }, true)
        if (pair) TranslationBlock(translation, waiting, Modifier.fillMaxWidth()) { body(it, false) }
    }
}

@Composable
private fun TranslationBlock(text: String?, waiting: Boolean, modifier: Modifier, content: @Composable (String) -> Unit) {
    val rule = if (text != null) colors.primary else colors.outlineVariant
    Box(modifier.drawBehind { drawRect(rule, size = Size(2.dp.toPx(), size.height)) }.padding(start = Space.md + 2.dp)) {
        if (text != null) {
            content(text)
        } else if (waiting) {
            Column(Modifier.fillMaxWidth().padding(vertical = Space.sm), verticalArrangement = Arrangement.spacedBy(Space.md)) {
                for (fraction in listOf(.94f, .64f)) {
                    Box(Modifier.fillMaxWidth(fraction).height(10.dp).background(colors.surfaceVariant, RoundedCornerShape(3.dp)))
                }
            }
        } else Text("未翻訳", fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
    }
}
