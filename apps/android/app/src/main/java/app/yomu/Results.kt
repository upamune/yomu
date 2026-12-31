package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonPrimitive

@Composable
private fun Preview(m: ReaderModel, article: Article?) {
    if (m.reading.images && article?.image != null) {
        Photo(m, "article/${article.id}", Modifier.size(56.dp).clip(MaterialTheme.shapes.small).background(colors.surfaceContainer))
    }
}

@Composable
private fun Headline(title: String, caption: String?) {
    Column(verticalArrangement = Arrangement.spacedBy(Space.xs)) {
        Text(title, fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 3, overflow = TextOverflow.Ellipsis)
        if (!caption.isNullOrBlank()) Text(caption, fontSize = 13.sp, lineHeight = 19.sp,
            color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ResultRow(m: ReaderModel, title: String, a: Article?, issueItem: IssueItem? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clickable(role = Role.Button, enabled = issueItem != null || a != null) {
            if (issueItem != null) m.cite(issueItem.articleId, issueItem.revision)
            else if (a != null) m.open(a)
        }.padding(horizontal = Space.md, vertical = Space.md), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.md)) {
            Column(Modifier.weight(1f)) {
                Headline(title, when {
                    a != null -> "${a.source}  ·  ${stamp(a.published, true)}"
                    issueItem == null -> "この記事は利用できません"
                    else -> null
                })
            }
            Preview(m, a)
        }
        if (issueItem == null && a != null) {
            Action(if (a.saved) Glyph.Saved else Glyph.Bookmark, if (a.saved) "保存を解除" else "あとで読む",
                tint = if (a.saved) colors.primary else colors.onSurfaceVariant) { m.change(a, "saved", JsonPrimitive(!a.saved)) }
        }
    }
}

@Composable
internal fun SearchResults(m: ReaderModel, text: String, turn: AgentTurn) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val articles = m.articlesById
    val ids = turn.results
    Column(Modifier.fillMaxWidth()) {
        Text(text, color = colors.onSurfaceVariant, fontSize = 14.sp, modifier = Modifier.padding(bottom = Space.md))
        Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).border(1.dp, colors.outlineVariant, MaterialTheme.shapes.medium)) {
            (if (expanded) ids else ids.take(3)).forEachIndexed { i, id ->
                if (i > 0) HorizontalDivider()
                val article = articles[id]
                ResultRow(m, article?.title ?: turn.details.getOrNull(i) ?: "記事", article)
            }
            if (ids.size > 3) {
                HorizontalDivider()
                TextButton({ expanded = !expanded }, Modifier.fillMaxWidth()) {
                    Text(if (expanded) "折りたたむ" else "残り ${ids.size - 3} 件を表示")
                    Icon(if (expanded) Glyph.ChevronUp else Glyph.ChevronDown, null, Modifier.size(18.dp))
                }
            }
        }
    }
}

internal fun IssueItem.match(articles: Map<String, Article>) = articles[articleId]?.takeIf { it.revision == revision }

@Composable
private fun IssueRow(m: ReaderModel, issue: Issue, expanded: Boolean, onClick: () -> Unit) {
    val articles = m.articlesById
    val matches = remember(issue, articles) { issue.items.mapNotNull { it.match(articles) } }
    val sources = matches.map { it.source }.distinct().take(3).joinToString(" · ")
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick)
        .semantics { stateDescription = if (expanded) "開いています" else "閉じています" }
        .padding(horizontal = Space.lg, vertical = Space.lg), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Space.md)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.xs)) {
            val series = if (issue.title == "定時便") "" else "${issue.title}  ·  "
            Text("$series${stamp(issue.at)}  ·  ${issue.items.size}件", fontSize = 13.sp, color = colors.onSurfaceVariant)
            Headline(issue.items.firstOrNull()?.title ?: issue.title,
                sources.ifBlank { issue.summary.ifBlank { issue.items.getOrNull(1)?.title.orEmpty() } })
        }
        Preview(m, matches.firstOrNull { it.image != null })
        Icon(if (expanded) Glyph.ChevronUp else Glyph.ChevronDown, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
    }
}

@Composable
internal fun Issues(m: ReaderModel) {
    val issues = remember(m.data.issues) { m.data.issues.sortedByDescending { it.at } }
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().background(colors.surface)) {
        Header("定時便", m::back) { Action(Glyph.Clock, "配信設定") { m.navigate("delivery") } }
        HorizontalDivider()
        LazyColumn {
            item {
                Column(Modifier.padding(Space.lg)) {
                    Note("設定した時刻に、購読先の新着をまとめてお届けします。")
                    if (issues.isEmpty()) TextButton({ m.navigate("delivery") }) { Text("配信時刻を設定") }
                }
            }
            for (issue in issues) {
                val expanded = issue.id == m.reading.issueId
                item(key = issue.id) {
                    IssueRow(m, issue, expanded) {
                        m.update(m.reading.copy(issueId = if (expanded) null else issue.id))
                    }
                    HorizontalDivider()
                }
                if (expanded) {
                    item {
                        Column(Modifier.padding(horizontal = Space.lg, vertical = Space.sm)) {
                            if (issue.summary.isNotBlank()) Text(issue.summary, lineHeight = 26.sp)
                            TextButton({ m.chat("issue") }) { Text("この号に質問") }
                        }
                    }
                    itemsIndexed(issue.items, key = { i, _ -> "${issue.id}/$i" }) { i, item ->
                        ResultRow(m, "${i + 1}. ${item.title}", item.match(m.articlesById), item)
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}
