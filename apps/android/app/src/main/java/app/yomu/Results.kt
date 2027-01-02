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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonPrimitive
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal fun briefingDate(at: Long): String {
    if (at <= 0) return "日付不明"
    val date = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault())
    return DateTimeFormatter.ofPattern("yyyy年M月d日（E）", Locale.JAPANESE).format(date)
}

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
private fun ResultRow(m: ReaderModel, title: String, a: Article?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).clickable(role = Role.Button, enabled = a != null) {
            if (a != null) m.open(a)
        }.padding(horizontal = Space.md, vertical = Space.md), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.md)) {
            Column(Modifier.weight(1f)) {
                Headline(title, when {
                    a != null -> "${a.source}  ·  ${stamp(a.published, true)}"
                    else -> "この記事は利用できません"
                })
            }
            Preview(m, a)
        }
        if (a != null) {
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

@Composable
private fun NoticeCard(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = colors.surfaceContainer) {
        Row(Modifier.padding(Space.md), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
            Icon(icon, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
            Text(text, Modifier.weight(1f), fontSize = ReaderType.summary, lineHeight = 21.sp, color = colors.onSurface)
        }
    }
}

@Composable
private fun TopicSources(m: ReaderModel, issue: Issue, topic: IssueTopic) {
    val articles = m.articlesById
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
        .background(colors.surfaceContainerLow).border(1.dp, colors.outlineVariant, MaterialTheme.shapes.medium)) {
        topic.articleIds.forEachIndexed { index, articleId ->
            if (index > 0) HorizontalDivider()
            val item = issue.topicItem(articleId)
            val available = item != null
            val article = articles[articleId]
            Row(Modifier.fillMaxWidth().clickable(enabled = available, role = Role.Button, onClickLabel = "記事を開く") {
                item?.let { m.cite(it.articleId, it.revision) }
            }.heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.md, vertical = Space.sm),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                Icon(Glyph.FileText, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.micro)) {
                    Text(item?.title ?: article?.title ?: "この記事は利用できません",
                        fontSize = ReaderType.label, lineHeight = 22.sp, fontWeight = FontWeight.Medium,
                        maxLines = 2, overflow = TextOverflow.Ellipsis,
                        color = if (available) colors.onSurface else colors.onSurfaceVariant)
                    when {
                        article != null -> Text(article.source, fontSize = ReaderType.meta, color = colors.onSurfaceVariant,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        item != null -> Text("元の記事を取得して開きます", fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                    }
                }
                if (available) Icon(Glyph.ChevronRight, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun TopicSection(m: ReaderModel, issue: Issue, topic: IssueTopic) {
    val representativeId = topic.articleIds.firstOrNull()
    val representative = representativeId?.let { m.articlesById[it] }
    Column(Modifier.fillMaxWidth().padding(horizontal = Space.lg, vertical = Space.lg),
        verticalArrangement = Arrangement.spacedBy(Space.sm)) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f).padding(top = Space.xs), verticalArrangement = Arrangement.spacedBy(Space.xs)) {
                Text(topicKindLabel(topic.kind), color = colors.primary, fontSize = ReaderType.meta, fontWeight = FontWeight.SemiBold)
                Text(topic.title, modifier = Modifier.semantics { heading() },
                    style = LocalTextStyle.current.copy(lineBreak = LineBreak.Heading),
                    fontSize = 19.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold)
            }
            if (representative != null) {
                Action(if (representative.saved) Glyph.Saved else Glyph.Bookmark,
                    if (representative.saved) "代表記事の保存を解除" else "代表記事をあとで読む",
                    tint = if (representative.saved) colors.primary else colors.onSurfaceVariant,
                    onClick = { m.change(representative, "saved", JsonPrimitive(!representative.saved)) })
            }
        }
        if (topic.summary.isNotBlank()) Text(topic.summary, fontSize = 16.sp, lineHeight = 27.sp, color = colors.onSurface)
        if (topic.articleIds.isNotEmpty()) TopicSources(m, issue, topic)
    }
}

@Composable
internal fun Issues(m: ReaderModel) {
    val issues = remember(m.data.issues) { m.data.issues.sortedByDescending { it.at } }
    val issue = issues.briefingAt(m.reading.issueId)
    val index = if (issue == null) -1 else issues.indexOfFirst { it.id == issue.id }
    val paused = m.data.settings.times.isEmpty() || m.data.settings.weekdays.isEmpty()
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize().background(colors.surface)) {
        Header("朝のブリーフィング", m::back) {
            Action(Glyph.Clock, "ブリーフィングの設定") { m.navigate("delivery") }
        }
        HorizontalDivider()
        if (paused) {
            Column(Modifier.padding(horizontal = Space.lg, vertical = Space.sm)) {
                NoticeCard(Glyph.Pause, "朝のブリーフィングは一時停止中です。設定から再開できます。")
            }
            HorizontalDivider()
        }
        if (issue == null) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Space.xl),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.md)) {
                Spacer(Modifier.height(40.dp))
                Icon(Glyph.Clock, null, Modifier.size(40.dp), tint = colors.onSurfaceVariant)
                Section("朝のブリーフィングはまだありません")
                Note("新しい記事がない日は発行されません。配信を一時停止しているときは、設定で再開できます。")
                OutlinedButton({ m.navigate("delivery") }, Modifier.heightIn(min = ReaderSize.androidTouch)) {
                    Text("ブリーフィングと外部配信")
                }
            }
        } else {
            Row(Modifier.fillMaxWidth().padding(horizontal = Space.xs), verticalAlignment = Alignment.CenterVertically) {
                Action(Glyph.ChevronLeft, "前の日", enabled = index < issues.lastIndex) {
                    issues.getOrNull(index + 1)?.let { m.selectIssue(it.id) }
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(Space.micro)) {
                    Text(briefingDate(issue.at), fontSize = ReaderType.label, lineHeight = 22.sp,
                        fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 2)
                    if (issues.size > 1) Text("${index + 1} / ${issues.size} 日分", fontSize = ReaderType.meta,
                        color = colors.onSurfaceVariant, maxLines = 1)
                }
                Action(Glyph.ChevronRight, "次の日", enabled = index > 0) {
                    issues.getOrNull(index - 1)?.let { m.selectIssue(it.id) }
                }
            }
            HorizontalDivider()
            key(issue.id) {
                LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(bottom = 48.dp)) {
                    item {
                        Column(Modifier.fillMaxWidth().padding(horizontal = Space.lg, vertical = Space.lg),
                            verticalArrangement = Arrangement.spacedBy(Space.md)) {
                            Text("${NumberFormat.getIntegerInstance().format(issue.items.size)}件から${NumberFormat.getIntegerInstance().format(issue.topics.size)}つの話題",
                                fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                            if (issue.summary.isNotBlank()) Text(issue.summary, fontSize = 16.sp, lineHeight = 27.sp)
                            if (!issue.generated) {
                                NoticeCard(Glyph.Sparkles, "AI で生成できませんでした。見出しと原文リンクをそのまま表示しています。")
                            }
                            OutlinedButton({ m.chat("issue") }, Modifier.heightIn(min = ReaderSize.androidTouch)) {
                                Icon(Glyph.Sparkles, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(Space.sm))
                                Text("このブリーフィングに質問")
                            }
                        }
                        HorizontalDivider()
                    }
                    itemsIndexed(issue.topics, key = { i, _ -> "${issue.id}/topic/$i" }) { _, topic ->
                        TopicSection(m, issue, topic)
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}
