package app.yomu

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

internal fun TranslatedText.progressLabel(total: Int): String? {
    if (!visible || phase == TranslationPhase.Idle) return null
    val label = when (phase) {
        TranslationPhase.Loading -> "翻訳中"
        TranslationPhase.Connecting -> "再接続中"
        TranslationPhase.Failed -> "翻訳を中断"
        TranslationPhase.Paused -> "一時停止"
        TranslationPhase.Idle -> return null
    }
    return if (single == null) "$label  ${lines.size} / $total" else "$label  段落 ${single + 1}"
}

@Composable
internal fun TranslationRule(state: TranslatedText, total: Int) {
    // The progress track occupies the same slot as the toolbar divider.
    val fraction = if (state.phase == TranslationPhase.Idle) 1f else state.lines.size.toFloat() / total.coerceAtLeast(1)
    Box(Modifier.fillMaxWidth().height(2.dp)) {
        HorizontalDivider(Modifier.align(Alignment.BottomStart))
        androidx.compose.animation.AnimatedVisibility(state.visible && state.phase != TranslationPhase.Idle,
            enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
            Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(2.dp).background(colors.primary))
        }
    }
}

@Composable
internal fun TranslationControls(m: ReaderModel) {
    val state = m.translation
    if (state.loading) Action(Glyph.Pause, "翻訳を一時停止", enabled = m.reading.translation?.id != null, onClick = m::pauseTranslation)
    else TextButton({ m.translate(if (state.single != null) 't' else state.mode, resume = true) }) {
        Text(if (state.phase == TranslationPhase.Failed) "再試行" else "再開")
    }
    Action(Glyph.X, "原文に戻す") { m.translate('1') }
}

@Composable
internal fun TranslationLabels() {
    Row(Modifier.widthIn(max = 1080.dp).fillMaxWidth().padding(horizontal = Space.xl, vertical = Space.sm),
        horizontalArrangement = Arrangement.spacedBy(Space.lg)) {
        Text("原文", Modifier.weight(1f), fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
        Text("日本語訳", Modifier.weight(1f).padding(start = Space.md), fontSize = ReaderType.meta,
            color = colors.primary, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun TranslationPair(index: Int, state: TranslatedText, parallel: Boolean, top: Dp,
    body: @Composable (translation: String?, primary: Boolean) -> Unit, inset: Dp = Space.xl) {
    val pair = state.mode == '2' || state.single == index
    val translation = state.lines[index]
    val waiting = state.loading && translation == null
    val modifier = Modifier.fillMaxWidth().padding(horizontal = inset).padding(top = top, bottom = if (top > 0.dp) Space.sm else Space.lg)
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
