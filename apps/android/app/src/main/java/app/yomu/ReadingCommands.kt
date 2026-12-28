package app.yomu

import android.content.res.Configuration
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable

@Serializable
internal data class Translation(val start: Int, val paragraphs: List<String>, val next: Int? = null)
internal data class TranslatedText(
    val provider: String = "", val mode: Char = '1', val single: Int? = null,
    val lines: Map<Int, String> = emptyMap(), val next: Int? = 0
) {
    fun prepared(rss: ReadingBrief?): TranslatedText {
        val text = rss?.translation ?: return this
        if (rss.status != "ready" || (provider.isNotBlank() && provider != rss.provider) ||
            (provider == rss.provider && next == null)) return this
        return copy(provider = rss.provider, next = null, lines = text.indices.associateWith { text[it] })
    }
    fun append(batch: Translation, one: Boolean) = copy(
        lines = lines + batch.paragraphs.mapIndexed { i, text -> i + batch.start to text },
        next = if (one) next else batch.next
    )
}

internal val jumps = mapOf("all" to "G A", "unread" to "G U", "later" to "G S",
    "archive" to "G E", "duplicates" to "G D", "picks" to "G P", "star" to "G F", "wiki" to "G W")
internal val readingModes = mapOf('1' to "原文で読む", '2' to "原文と日本語を並べる", '3' to "日本語だけで読む", 't' to "この段落だけ翻訳")
private val commands = mapOf(
    "/" to "検索", "?" to "キーボード操作", "J" to "次の記事", "K" to "前の記事",
    "L" to "URL を追加", "E" to "読み終えて次へ",
    "S" to "あとで読む", "M" to "既読・未読", "F" to "スター", "R" to "スター・強調・タグを変更",
    "H" to "ハイライトを追加", "N" to "ハイライト", "Q" to "ライブラリに質問",
    "A" to "この段落について AI に質問"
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

@Composable
internal fun ReadingModes(m: ReaderModel) {
    val state = m.translation
    val providers = m.data.settings.providers
    val cached = m.data.settings.ai.cached(m.article?.rss)
    val selectedProvider = state.provider.ifBlank { cached?.takeIf { it.translation != null }?.provider ?: m.preferred("translation").orEmpty() }
    var menu by remember { mutableStateOf(false) }
    Box {
        Action(Icons.Outlined.Translate, "翻訳と本文の表示",
            tint = if (state.mode != '1' || state.single != null) colors.primary else colors.onSurfaceVariant) { menu = true }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            readingModes.forEach { (key, title) ->
                val selected = if (state.single != null) key == 't' else state.mode == key
                DropdownMenuItem(
                    text = { Text(if (key == 't' && selected) "段落の訳を隠す" else title,
                        color = if (selected) colors.primary else colors.onSurface) },
                    trailingIcon = { KeyHint(key.uppercase()) },
                    onClick = { menu = false; m.translate(key) }
                )
            }
            if (state.next != null && state.next > 0 && state.mode != '1') {
                DropdownMenuItem(text = { Text("続きを翻訳") }, onClick = {
                    menu = false
                    m.translate(state.mode, more = true)
                })
            }
            HorizontalDivider()
            if (cached?.translation != null && selectedProvider == cached.provider) {
                Text("翻訳済み · " + providerLabel(selectedProvider), Modifier.padding(horizontal = Space.lg, vertical = Space.sm), fontSize = ReaderType.meta)
            }
            if (providers.isEmpty() && cached?.translation == null) {
                Text("「設定」の「AI プロバイダー」を確認してください。", Modifier.padding(Space.lg), fontSize = ReaderType.meta)
            } else if (providers.isNotEmpty()) {
                Text("翻訳に使う接続先", Modifier.padding(horizontal = Space.lg, vertical = Space.sm), fontSize = ReaderType.meta)
                providers.forEach { provider ->
                    val selected = provider == selectedProvider
                    DropdownMenuItem(text = { Text(if (provider == "mock") "テスト用の翻訳" else m.data.settings.ai.label("translation", provider),
                        color = if (selected) colors.primary else colors.onSurface) }, onClick = {
                        if (!selected) m.translation = TranslatedText(provider)
                    })
                }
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
