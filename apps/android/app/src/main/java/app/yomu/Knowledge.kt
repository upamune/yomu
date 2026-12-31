package app.yomu

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun Issues(m: ReaderModel) {
    val r = m.reading
    Screen("定時便", m, { Action(Glyph.Clock, "配信設定") { m.navigate("delivery") } }) {
        if (m.data.issues.isEmpty()) Note("発行された号がここに届きます。")
        m.data.issues.sortedByDescending { it.at }.forEach { issue ->
            LinkRow(Glyph.Newspaper, issue.title, issue.id == r.issueId) {
                m.update(r.copy(issueId = if (r.issueId == issue.id) null else issue.id))
            }
            Note("${stamp(issue.at)} ・ ${issue.items.size}件")
            if (issue.id == r.issueId) {
                if (issue.summary.isNotBlank()) Text(issue.summary, lineHeight = 26.sp)
                FlowRow {
                    TextButton({ m.chat("issue") }) { Text("この号に質問") }
                }
                issue.items.forEachIndexed { i, item ->
                    TextButton({ m.cite(item.articleId, item.revision) }) { Text("${i + 1}. ${item.title}") }
                }
            }
            HorizontalDivider()
        }
    }
}

@Composable
internal fun Proposals(m: ReaderModel) {
    Screen("変更の提案", m) {
        m.data.proposals.forEach { p ->
            Section(p.title)
            Note("承認待ち ・ ${p.kind}")
            p.warnings.forEach { Text(it, color = colors.error) }
            if (p.before.isNotBlank()) {
                Note("変更前")
                SelectionContainer { Text(p.before, color = colors.onSurfaceVariant) }
            }
            Note("変更後")
            SelectionContainer { Text(p.after) }
            References(m, p.citations)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                Button({ m.post("/approve", json("id" to p.id, "accept" to true)) }, enabled = m.busy == 0) { Text("変更を承認") }
                OutlinedButton({ m.post("/approve", json("id" to p.id, "accept" to false)) }, enabled = m.busy == 0) { Text("却下") }
            }
            HorizontalDivider()
        }
    }
}

@Composable
internal fun Notebook(m: ReaderModel) {
    var query by rememberSaveable { mutableStateOf("") }
    var tag by rememberSaveable { mutableStateOf("") }
    val entries = remember(m.data.articles) {
        m.data.articles.flatMap { a -> a.highlights.map { a to it } }
    }
    val tags = remember(entries) { entries.flatMap { it.first.tags + it.second.tags }.distinct().sorted() }
    val context=androidx.compose.ui.platform.LocalContext.current
    val exportClips=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
        uri?.let {m.exportClips(it)}
    }
    Screen("ハイライト", m) {
        if(entries.any {it.second.seconds!=null}) TextButton({exportClips.launch("yomu-clips.md")}) {
            Icon(Glyph.Download,null)
            Text(" クリップを Markdown で書き出す")
        }
        Field("引用、注釈、記事名、タグで検索",query,{ query = it })
        if (tags.isNotEmpty()) Choices(listOf("" to "すべて") + tags.map { it to "#$it" },tag) { tag = it }
        if (entries.isEmpty()) Note("記事の本文を選んでハイライトを追加できます。")
        for ((a,h) in entries) {
            val names = (a.tags + h.tags).distinct()
            val haystack = (listOf(a.title,a.source,h.quote,h.note) + names).joinToString(" ")
            if (tag.isNotEmpty() && tag !in names || normalize(query) !in normalize(haystack)) continue
            HorizontalDivider()
            Note(if (h.translation == null) a.title else "訳文 ・ ${a.title}")
            if (h.seconds!=null && a.episode!=null) {
                Row {
                    TextButton({m.player.start(a,h.seconds);m.open(a)}) {
                        Icon(Glyph.CirclePlay,null)
                        Text(" ${playbackTime(h.seconds)} から再生")
                    }
                    TextButton({
                        val message=listOf(h.note,h.quote,"${a.title}　${playbackTime(h.seconds)}",a.url).filter { it.isNotBlank() }.joinToString("\n")
                        val intent=android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                            type="text/plain"
                            putExtra(android.content.Intent.EXTRA_TEXT,message)
                        }
                        context.startActivity(android.content.Intent.createChooser(intent,null))
                    }) { Text("共有") }
                }
            }
            TextButton({ m.cite(a.id,h.revision,h.paragraph, mark = h) }) { Text(h.quote) }
            if (h.note.isNotBlank()) Text(h.note)
            if (names.isNotEmpty()) Note(names.joinToString(" ") { "#$it" })
            TextButton({ m.update(m.reading.copy(page = "annotation", annotation = h, tagDraft = null, markTarget = a.id,returnTo="notes")) }) {
                Text("注釈とタグを編集")
            }
        }
    }
}

@Composable
internal fun KnowledgePanel(m: ReaderModel) {
    when (m.reading.page) {
        "notes" -> Notebook(m)
        "annotation" -> AnnotationEditor(m)
        "proposals" -> Proposals(m)
    }
}

@Composable
private fun AnnotationEditor(m: ReaderModel) {
    val h = m.reading.annotation ?: return
    val article = m.data.articles.find { it.id == m.reading.markTarget } ?: return
    val note = h.note
    val tags = m.reading.tagDraft ?: h.tags.joinToString(" ")
    val names = tags.split(Regex("[\\s,、　]+")).filter { it.isNotEmpty() }.distinct()
    Screen("ハイライトと注釈",m) {
        Note(if (h.translation == null) article.title else "訳文 ・ ${article.title}")
        Text(h.quote)
        Field("注釈", note, { m.update(m.reading.copy(annotation = h.copy(note = it))) }, 3)
        Field("タグをスペースで区切る", tags, { m.update(m.reading.copy(tagDraft = it)) })
        val valid = note.length <= 4000 && names.size <= 24 && names.all { it.length <= 80 }
        if (!valid) Note("注釈は4,000文字、タグは各80文字で24個までです。")
        Button({ m.saveMark(h.copy(note = note, tags = names)) },enabled = valid) { Text("ハイライトを保存") }
        if (article.highlights.any { it.id == h.id }) TextButton({ m.saveMark(h,delete = true) }) { Text("ハイライトを削除") }
    }
}

@Composable
internal fun Research(m: ReaderModel) {
    val r = m.reading
    val refs = r.evidence
    val provider = m.preferred("library")
    val providers = m.data.settings.generalProviders
    var selected by rememberSaveable(refs) { mutableStateOf(refs.orEmpty().map { it.articleId }) }
    Screen("ライブラリに質問",m) {
        Field("質問",r.question,{ m.update(r.copy(question = it,evidence = null,answer = null)) },2)
        when {
            r.answer != null -> {
                ChatMessage(m, r.answer, false)
            }
            refs == null -> Button({ m.findEvidence() },enabled = r.question.isNotBlank() && m.busy == 0) { Text("送信前に資料を探す") }
            refs.isEmpty() -> Note("本文に見つかりません。キーワードを変えてください。")
            else -> {
                Note("質問とチェックした引用だけを送ります。")
                refs.forEach { c ->
                    Row {
                        Checkbox(c.articleId in selected,{ on -> selected = if (on) selected + c.articleId else selected - c.articleId })
                        Column {
                            Note(m.data.articles.find { it.id == c.articleId }?.title.orEmpty())
                            Text(c.quote)
                        }
                    }
                }
                if (providers.isEmpty()) Note("「設定」の「AI の設定」を確認してください。")
                ProfileNote(m, "library")
                Button({ provider?.let { m.askLibrary(refs.filter { it.articleId in selected }, it) } },
                    enabled = selected.isNotEmpty() && provider in providers && m.busy == 0) { Text("選んだ資料で質問") }
            }
        }
    }
}
