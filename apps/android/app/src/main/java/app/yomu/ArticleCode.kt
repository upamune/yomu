package app.yomu

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

internal fun AnnotatedString.Builder.applySyntax(spans: List<List<Int>>, palette: List<Color>) {
    for (span in spans) {
        if (span.size != 3) continue
        val (start, end, tone) = span
        if (start < 0 || end <= start || end > length) continue
        val color = palette.getOrNull(tone) ?: continue
        addStyle(SpanStyle(color = color), start, end)
    }
}

@Composable
internal fun ArticleCode(language: String, source: String, headerHeight: (Int) -> Unit, content: @Composable () -> Unit) {
    val context = LocalContext.current
    var copied by remember(source) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) { delay(1800); copied = false }
    }
    val shape = RoundedCornerShape(Radius.row)
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.xl).padding(bottom = Space.lg)
        .clip(shape).background(colors.surfaceContainer).border(1.dp, colors.outlineVariant, shape)) {
        Row(Modifier.fillMaxWidth().onSizeChanged { headerHeight(it.height) }
            .padding(start = Space.lg, end = Space.xs), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Code, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
            Text(language.ifEmpty { "コード" }, Modifier.weight(1f).padding(horizontal = Space.sm),
                fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
            Action(if (copied) Icons.Outlined.Check else Icons.Outlined.ContentCopy,
                if (copied) "コピーしました" else "コードをコピー") {
                context.getSystemService(ClipboardManager::class.java)
                    .setPrimaryClip(ClipData.newPlainText("コード", source))
                copied = true
            }
        }
        Box(Modifier.fillMaxWidth().padding(bottom = Space.lg).horizontalScroll(rememberScrollState())
            .padding(horizontal = Space.lg)) { content() }
    }
}
