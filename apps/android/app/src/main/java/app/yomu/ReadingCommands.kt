package app.yomu

import android.content.res.Configuration
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.sp
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable

@Serializable
internal data class TranslationProgress(
    val id: String, val status: String, val start: Int, val paragraphs: List<String>, val done: Int, val total: Int
)
internal enum class TranslationPhase { Idle, Loading, Connecting, Paused, Failed }

internal data class TranslatedText(
    val mode: Char = '1', val single: Int? = null,
    val lines: Map<Int, String> = emptyMap(),
    val phase: TranslationPhase = TranslationPhase.Idle
) {
    val visible get() = mode != '1' || single != null
    val loading get() = phase == TranslationPhase.Loading || phase == TranslationPhase.Connecting

    fun prepared(rss: ReadingBrief?): TranslatedText {
        val text = rss?.translation ?: return this
        if (lines.size == text.size) return this
        return copy(lines = text.indices.associateWith { text[it] }, phase = TranslationPhase.Idle)
    }

    fun receive(page: TranslationProgress, total: Int): TranslatedText {
        require(page.id.isNotBlank() && page.total == (if (single == null) total else 1) &&
            page.start == (single ?: 0) + lines.size && page.done == lines.size + page.paragraphs.size &&
            page.done <= page.total && (page.status == "ready") == (page.done == page.total) &&
            page.start + page.paragraphs.size <= total)
        val phase = when (page.status) {
            "queued", "running" -> TranslationPhase.Loading
            "paused" -> TranslationPhase.Paused
            "ready" -> TranslationPhase.Idle
            "failed" -> TranslationPhase.Failed
            else -> error("不明な翻訳状態")
        }
        return copy(phase = phase, lines = if (page.paragraphs.isEmpty()) lines
            else lines + page.paragraphs.mapIndexed { i, text -> page.start + i to text })
    }
}

internal val jumps = mapOf("all" to "G A", "unread" to "G U", "later" to "G S",
    "archive" to "G E", "duplicates" to "G D", "picks" to "G P", "star" to "G F", "wiki" to "G W")
internal val readingModes = mapOf('1' to "原文", '2' to "対訳", '3' to "日本語訳")
private val commands = mapOf(
    "/" to "検索", "?" to "キーボード操作", "J" to "次の記事", "K" to "前の記事",
    "L" to "URL を追加", "E" to "読み終えて次へ",
    "S" to "あとで読む", "M" to "既読・未読", "F" to "スター", "R" to "スター・強調・タグを変更",
    "H" to "ハイライトを追加", "N" to "ハイライト", "Q" to "ライブラリに質問",
    "A" to "記事や選択範囲を AI に質問", "T" to "この段落を翻訳"
) + readingModes.mapKeys { it.key.uppercase() } +
    jumps.entries.associate { (id, key) -> key to (destinations[id]?.first ?: "Wiki") }

internal fun keyboardAvailable(type: Int, hidden: Int) =
    type == Configuration.KEYBOARD_QWERTY && hidden != Configuration.HARDKEYBOARDHIDDEN_YES

internal val hasHardwareKeyboard: Boolean
    @Composable get() = with(LocalConfiguration.current) { keyboardAvailable(keyboard, hardKeyboardHidden) }

@Composable
internal fun KeyHint(key: String?) {
    if (key != null && hasHardwareKeyboard) {
        Text(key, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall,
            modifier = Modifier.padding(horizontal = 2.dp), maxLines = 1)
    }
}

internal val barCaptionSize = 11.sp

@Composable
internal fun RowScope.ReadingAction(icon: ImageVector, caption: String, label: String, shortcut: String? = null,
    enabled: Boolean = true, active: Boolean = false, width: Dp? = null, onClick: () -> Unit) {
    Box(if (width == null) Modifier.weight(1f) else Modifier.width(width)) {
        BarButton(icon, caption, label, shortcut, enabled, active, onClick)
    }
}

@Composable
private fun BarButton(icon: ImageVector, caption: String, label: String, shortcut: String? = null,
    enabled: Boolean = true, active: Boolean = false, onClick: () -> Unit) {
    val color = if (active) colors.primary else colors.onSurfaceVariant.copy(alpha = if (enabled) 1f else .35f)
    val short = androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.1f
    val text = if (short && caption == "保存済") "保存" else caption
    Column(Modifier.fillMaxWidth().clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }.heightIn(min = 54.dp), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(22.dp), tint = color)
            KeyHint(shortcut)
        }
        Text(text, Modifier.padding(top = Space.xs).clearAndSetSemantics {}, fontSize = barCaptionSize,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center, letterSpacing = 0.sp, lineHeight = 14.sp, color = color)
    }
}

@Composable
internal fun RowScope.ReadingModes(m: ReaderModel, compact: Boolean = false) {
    val state = m.translation
    var menu by remember { mutableStateOf(false) }
    Box(if (compact) Modifier else Modifier.weight(1f)) {
        if (compact) Action(Glyph.Languages, "翻訳と本文の表示", tint = if (state.visible) colors.primary else colors.onSurfaceVariant) { menu = true }
        else BarButton(Glyph.Languages, "翻訳", "翻訳と本文の表示", active = state.visible) { menu = true }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            readingModes.forEach { (key, title) ->
                val selected = state.mode == key && state.single == null
                DropdownMenuItem(
                    text = { Text(title) },
                    trailingIcon = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (selected) Icon(Glyph.Check, "選択中", tint = colors.primary)
                            KeyHint(key.uppercase())
                        }
                    },
                    onClick = { menu = false; if (!selected) m.translate(key) }
                )
            }
        }
    }
}

@Composable
internal fun CommandDialog(m: ReaderModel) {
    val palette = m.showCommands
    var query by remember { mutableStateOf("") }
    var index by remember { mutableIntStateOf(0) }
    val scroll = rememberScrollState()
    val focus = remember { FocusRequester() }
    val entries = commands.filter { (key, name) ->
        (key + name).replace(" ", "").contains(query.replace(" ", ""), ignoreCase = true)
    }.entries.toList()
    fun dismiss() { m.showKeys = false; m.showCommands = false }
    fun perform(key: String) {
        dismiss()
        if (m.reading.page == "menu") m.navigate("library")
        if (key.startsWith("G ")) m.jump(key) else m.shortcut(key.single())
    }
    fun enter() { entries.getOrNull(index)?.let { perform(it.key) } }
    AlertDialog(onDismissRequest = ::dismiss,
        title = { Text(if (palette) "コマンド" else "キーボード操作") },
        text = {
            Column {
                if (palette) {
                    LaunchedEffect(Unit) { focus.requestFocus() }
                    OutlinedTextField(query, { query = it; index = 0 },
                        modifier = Modifier.fillMaxWidth().focusRequester(focus).onPreviewKeyEvent { event ->
                            if (event.type != KeyEventType.KeyDown || entries.isEmpty()) return@onPreviewKeyEvent false
                            val delta = when (event.key) { Key.DirectionDown -> 1; Key.DirectionUp -> -1; else -> return@onPreviewKeyEvent false }
                            index = (index + delta + entries.size) % entries.size
                            true
                        }, singleLine = true, placeholder = { Text("操作名やキーで検索") },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = { enter() }))
                } else Note("Ctrl K　コマンド")
                if (entries.isEmpty()) Note("一致する操作がありません")
                Column(Modifier.verticalScroll(scroll)) {
                    entries.forEachIndexed { i, entry ->
                        val selected = palette && i == index
                        val reveal = remember { androidx.compose.foundation.relocation.BringIntoViewRequester() }
                        LaunchedEffect(selected, query) { if (selected) reveal.bringIntoView() }
                        Row(Modifier.fillMaxWidth().bringIntoViewRequester(reveal)
                            .background(if (selected) colors.primaryContainer else androidx.compose.ui.graphics.Color.Transparent)
                            .clickable { perform(entry.key) }.heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.sm),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(entry.value, Modifier.weight(1f))
                            Note(entry.key)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton({ dismiss() }) { Text("閉じる") } })
}
