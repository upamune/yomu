package app.yomu

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun ProfileNote(m: ReaderModel, use: String) {
    val profile = m.data.settings.ai.forUse(use)
    if (m.preferred(use) == null) {
        TextButton({ m.navigate("aiSettings") }) {
            Text(if (profile == null) "AI プロファイルを設定" else "「${profile.name}」を確認")
        }
    } else if (profile != null) {
        Text(profile.name, color = colors.onSurfaceVariant, fontSize = ReaderType.meta, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// Reserve at least 359dp of reading space next to a 320dp conversation.
// A separating hinge fixes the two widths, so neither pane may cross it.
internal fun questionSidebarWidth(width: Dp, fontScale: Float, hingeStart: Dp? = null, hingeEnd: Dp = 0.dp): Dp? {
    val scale = fontScale.coerceAtLeast(1f)
    if (hingeStart != null) {
        return (width - hingeEnd).takeIf { hingeStart >= 320.dp * scale && it >= 320.dp * scale }
    }
    if (width < 680.dp * scale) return null
    return (width * .38f).coerceIn(320.dp * scale, 420.dp * scale)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ArticleQuestionSheet(m: ReaderModel, article: Article) {
    ModalBottomSheet(onDismissRequest = m::back, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface) {
        ArticleChat(m, article, Modifier.fillMaxWidth().fillMaxHeight(.57f).imePadding(), docked = false)
    }
}

@Composable
internal fun ArticleChat(m: ReaderModel, article: Article, modifier: Modifier, docked: Boolean) {
    val r = m.reading
    val messages = remember(m.data.messages, r.thread) {
        m.data.messages.filter { it.thread == r.thread }.sortedWith(compareBy<Message> { it.at }.thenBy { it.role != "user" })
    }
    val quote = r.selection?.sourceQuote(article)
    val pending = messages.lastOrNull()?.pending == true
    Column(modifier.padding(horizontal = Space.lg)) {
        Row(Modifier.heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(if (quote == null) "この記事に質問" else "引用して質問", fontWeight = FontWeight.Bold, fontSize = ReaderType.reading)
                ProfileNote(m, "article")
            }
            Action(Icons.Outlined.OpenInFull, "対話を全画面で開く") {
                m.update(r.copy(page = "chat"))
            }
            Action(Icons.Outlined.Add, "新しい対話") { m.update(r.copy(thread = null)) }
            Action(Icons.Outlined.Close, "質問を閉じる", onClick = m::back)
        }
        Row(Modifier.fillMaxWidth().padding(vertical = Space.sm), verticalAlignment = Alignment.CenterVertically) {
            Text(quote?.let { "「$it」" } ?: article.title, Modifier.weight(1f), color = colors.onSurfaceVariant,
                fontSize = ReaderType.summary, lineHeight = 21.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (quote != null) Action(Icons.Outlined.Close, "記事全体に質問") {
                m.update(r.copy(selection = null, thread = null))
            }
        }
        HorizontalDivider()
        if (m.busy > 0) LinearProgressIndicator(Modifier.fillMaxWidth())
        val scroll = rememberLazyListState()
        LaunchedEffect(messages.lastOrNull()?.id, pending) {
            if (messages.isNotEmpty()) scroll.scrollToItem(messages.lastIndex)
        }
        LazyColumn(Modifier.fillMaxWidth().weight(1f), state = scroll, contentPadding = PaddingValues(vertical = Space.sm),
            verticalArrangement = Arrangement.spacedBy(Space.md)) {
            if (messages.isEmpty()) {
                items(article.rss?.questions?.takeIf { it.isNotEmpty() } ?: article.reading?.brief?.questions?.takeIf { it.isNotEmpty() }
                    ?: listOf("要点を3つにまとめて", "この主張の根拠は？")) { q ->
                    TextButton({ m.update(r.copy(draft = q)) }) { Text(q) }
                }
            }
            items(messages, key = { it.id }) { msg ->
                Column {
                    if (msg.pending) {
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                        Note("回答を待っています。閉じても対話履歴に残ります。")
                    } else {
                        Note(if (msg.role == "user") "あなた" else "回答")
                        SelectionContainer { Text(msg.text, lineHeight = 26.sp) }
                        References(m, msg.citations, keepChat = docked)
                        if (msg.role != "user" && msg.citations.isNotEmpty()) TextButton({
                            m.edit(text = msg.text, citations = msg.citations)
                        }) { Text("出典と一緒に Wiki に保存") }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(vertical = Space.sm), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(r.draft, { m.update(r.copy(draft = it)) }, Modifier.weight(1f),
                placeholder = { Text("質問を入力") }, maxLines = 3, shape = MaterialTheme.shapes.large)
            Action(Icons.AutoMirrored.Outlined.Send, "質問を送信", tint = colors.primary,
                enabled = r.draft.isNotBlank() && !pending && m.busy == 0 && m.preferred("article") != null) {
                m.ask(listOf(article.id))
            }
        }
    }
}
