package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun MemoSheet(m: ReaderModel, article: Article) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = m::back, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = colors.surface) {
        val height = if (expanded || WindowInsets.isImeVisible) 1f else .63f
        Box(Modifier.fillMaxWidth().imePadding().fillMaxHeight(height)) {
            MemoPanel(m, article, expanded) { expanded = !expanded }
        }
    }
}

private sealed class Entry(val key: String, val at: Long) {
    class Text(val memo: Memo) : Entry("memo:" + memo.id, memo.createdAt)
    class Mark(val mark: Highlight) : Entry("mark:" + mark.id, mark.createdAt ?: 0)
}

@Composable
internal fun MemoPanel(m: ReaderModel, a: Article, expanded: Boolean = false, toggle: (() -> Unit)? = null) {
    val scope = rememberCoroutineScope()
    val state = rememberLazyListState()
    var filter by rememberSaveable(a.id) { mutableStateOf(0) }
    var searching by rememberSaveable(a.id) { mutableStateOf(false) }
    var query by rememberSaveable(a.id) { mutableStateOf("") }
    val rows = remember(a.memos, a.highlights, filter, query) {
        val q = query.trim()
        buildList {
            if (filter != 2) a.memos.filter { it.text.contains(q,true) }.forEach { add(Entry.Text(it)) }
            if (filter != 1) a.highlights.filter { it.quote.contains(q,true) || it.note.contains(q,true) }
                .forEach { add(Entry.Mark(it)) }
        }.sortedByDescending { it.at }
    }
    val draft = m.reading.memoDrafts[a.id].orEmpty()
    fun setDraft(value: String) {
        val r = m.reading
        m.update(r.copy(memoDrafts = if (value.isEmpty()) r.memoDrafts - a.id else r.memoDrafts + (a.id to value)))
    }
    Column(Modifier.fillMaxSize().imePadding().background(colors.surface)) {
        Row(Modifier.fillMaxWidth().padding(start = Space.lg), verticalAlignment = Alignment.CenterVertically) {
            Text("メモ", fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(Space.sm))
            Note((a.memos.size + a.highlights.size).toString())
            Spacer(Modifier.weight(1f))
            Action(Glyph.Sparkles, "AI に質問") { m.chat("article") }
            Action(Glyph.Search, "メモを検索") { searching = !searching; query = "" }
            if (toggle != null) Action(if (expanded) Glyph.ChevronDown else Glyph.Maximize2,
                if (expanded) "シートを縮める" else "シートを広げる", onClick = toggle)
            Action(Glyph.X, "メモを閉じる") { m.back() }
        }
        HorizontalDivider()
        if (searching) Box(Modifier.padding(horizontal = Space.md)) { Field("メモや引用を検索", query, { query = it }) }
        Row(Modifier.fillMaxWidth().selectableGroup().horizontalScroll(rememberScrollState()).padding(horizontal = Space.md)) {
            listOf("すべて", "メモ", "ハイライト").forEachIndexed { index, label ->
                val selected = filter == index
                Box(Modifier.selectable(selected, role = Role.Tab) {
                    filter = index
                    scope.launch { state.scrollToItem(0) }
                }.heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.md), contentAlignment = Alignment.Center) {
                    Text(label, color = if (selected) colors.onSurface else colors.onSurfaceVariant,
                        fontWeight = FontWeight.Medium, fontSize = ReaderType.summary)
                    if (selected) Box(Modifier.matchParentSize()) {
                        HorizontalDivider(Modifier.align(Alignment.BottomCenter), thickness = 2.dp, color = colors.primary)
                    }
                }
            }
        }
        HorizontalDivider()
        LazyColumn(Modifier.fillMaxWidth().weight(1f), state, contentPadding = PaddingValues(horizontal = Space.lg)) {
            if (rows.isEmpty()) item { Note(when {
                query.isNotBlank() -> "一致するメモはありません"
                filter == 2 -> "本文を選択してハイライトできます"
                else -> "この記事に最初のメモを書きましょう"
            }) }
            items(rows, key = { it.key }) { entry ->
                MemoRow(m,a,entry, docked = toggle == null)
                HorizontalDivider()
            }
        }
        OutlinedTextField(draft, ::setDraft, Modifier.fillMaxWidth().padding(horizontal = Space.md, vertical = Space.xs),
            placeholder = { Text("この記事にメモ…") }, maxLines = 4, isError = draft.length > 4000,
            shape = MaterialTheme.shapes.large)
        Row(Modifier.fillMaxWidth().padding(horizontal = Space.md, vertical = Space.xs), verticalAlignment = Alignment.CenterVertically) {
            TextButton({ m.highlight() }, enabled = a.paragraphs.isNotEmpty()) {
                Icon(Glyph.Highlighter,null,Modifier.size(18.dp))
                Text(" 引用を追加")
            }
            Spacer(Modifier.weight(1f))
            if (draft.length > 3800) Note("${draft.length}/4000")
            Button({
                m.memo(a,draft)
                setDraft("")
                query = ""; searching = false
                if (filter == 2) filter = 0
                scope.launch { state.scrollToItem(0) }
            }, enabled = draft.isNotBlank() && draft.length <= 4000) { Text("追加") }
        }
    }
}

@Composable
private fun MemoRow(m: ReaderModel, article: Article, entry: Entry, docked: Boolean) {
    var menu by remember { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val memo = (entry as? Entry.Text)?.memo
    val mark = (entry as? Entry.Mark)?.mark
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val label = when {
            mark != null -> "ハイライト"
            memo?.kind == "saved" -> "保存時"
            memo?.kind == "ai" -> "AI"
            else -> "メモ"
        }
        Note(label)
        Spacer(Modifier.width(Space.sm))
        if (entry.at != 0L) Note(stamp(entry.at))
        Spacer(Modifier.weight(1f))
        Box {
            Action(Glyph.EllipsisVertical, "メモの操作") { menu = true }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem(text = { Text("編集") }, onClick = {
                    menu = false
                    if (mark != null) m.update(m.reading.copy(page = "annotation", annotation = mark, tagDraft = null, markTarget = article.id, returnTo = "memos"))
                    else editing = true
                })
                DropdownMenuItem(text = { Text("削除", color = colors.error) }, onClick = { menu = false; deleting = true })
            }
        }
    }
    if (mark != null) {
        Text(mark.quote, Modifier.fillMaxWidth().background(colors.tertiaryContainer, MaterialTheme.shapes.small)
            .clickable { m.cite(article.id,mark.revision,mark.paragraph,keepChat = docked,mark = mark) }.padding(Space.md),
            style = MaterialTheme.typography.bodyMedium, color = colors.onTertiaryContainer)
        Spacer(Modifier.height(Space.sm))
    }
    val text = memo?.text ?: mark?.note.orEmpty()
    if (text.isNotBlank()) Text(text, style = MaterialTheme.typography.bodyLarge)
    Spacer(Modifier.height(Space.md))
    if (editing && memo != null) {
        var value by rememberSaveable { mutableStateOf(memo.text) }
        AlertDialog(onDismissRequest = { editing = false }, title = { Text("メモを編集") },
            text = { OutlinedTextField(value, { value = it }, minLines = 3, maxLines = 7, isError = value.length > 4000) },
            confirmButton = { TextButton({ m.memo(article,value,editing = memo); editing = false }, enabled = value.isNotBlank() && value.length <= 4000) { Text("保存") } },
            dismissButton = { TextButton({ editing = false }) { Text("キャンセル") } })
    }
    if (deleting) AlertDialog(onDismissRequest = { deleting = false },
        title = { Text(if (mark == null) "このメモを削除しますか？" else "ハイライトと注釈を削除しますか？") },
        confirmButton = { TextButton({
            deleting = false
            if (mark != null) m.change(article,"annotation",JsonPrimitive(mark.id))
            else if (memo != null) m.change(article,"memo",JsonPrimitive(memo.id))
        }) { Text("削除",color = colors.error) } },
        dismissButton = { TextButton({ deleting = false }) { Text("キャンセル") } })
}
