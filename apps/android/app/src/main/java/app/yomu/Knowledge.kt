package app.yomu

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun Issues(m: ReaderModel) {
    val r = m.reading
    Screen("定時便", m, { Action(Icons.Outlined.Schedule, "配信設定") { m.navigate("delivery") } }) {
        if (m.data.issues.isEmpty()) Note("発行された号がここに届きます。")
        m.data.issues.sortedByDescending { it.at }.forEach { issue ->
            LinkRow(Icons.Outlined.Newspaper, issue.title, issue.id == r.issueId) {
                m.update(r.copy(issueId = if (r.issueId == issue.id) null else issue.id))
            }
            Note("${stamp(issue.at)} ・ ${issue.items.size}件")
            if (issue.id == r.issueId) {
                if (issue.summary.isNotBlank()) Text(issue.summary, lineHeight = 26.sp)
                FlowRow {
                    TextButton({ m.chat("issue") }) { Text("この号に質問") }
                    TextButton({ m.edit(text = issue.summary) }) { Text("Wiki へ") }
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
private fun References(m: ReaderModel, refs: List<Citation>) {
    refs.forEachIndexed { i, c ->
        val source = m.data.articles.find { it.id == c.articleId }
        Column(Modifier.fillMaxWidth().clickable { m.cite(c.articleId, c.revision, c.paragraph) }
            .heightIn(min = ReaderSize.androidTouch).padding(vertical = Space.sm)) {
            Text("［${i + 1}］${source?.title ?: "出典"} ・ 第${c.revision}版 §${c.paragraph + 1}", color = colors.primary, fontSize = ReaderType.summary)
            Note(c.quote)
        }
    }
}

@Composable
internal fun Chat(m: ReaderModel) {
    val r = m.reading
    val groups = m.data.messages.sortedBy { it.at }.groupBy { it.thread }.values.sortedByDescending { it.last().at }
    var history by rememberSaveable { mutableStateOf(false) }
    Screen("対話", m, {
        Action(Icons.Outlined.History, "対話履歴") { history = !history }
        Action(Icons.Outlined.Add, "新しい対話") { m.update(r.copy(thread = null, provider = m.chatProvider(r.context))); history = false }
    }) {
        if (history) {
            Section("これまでの対話")
            if (groups.isEmpty()) Note("まだ対話がありません。")
            groups.forEach { messages ->
                val first = messages.first()
                LinkRow(Icons.AutoMirrored.Outlined.Chat, first.text, first.thread == r.thread) {
                    history = false
                    m.update(r.copy(thread = first.thread, provider = first.provider))
                }
                Note("${providerLabel(first.provider)} ・ ${stamp(messages.last().at)}")
            }
        } else {
            groups.find { it.first().thread == r.thread }.orEmpty().forEach { msg ->
                Note(if (msg.role == "user") "あなた" else providerLabel(msg.provider))
                SelectionContainer { Text(msg.text, lineHeight = 26.sp) }
                References(m, msg.citations)
                if (msg.role != "user" && msg.citations.isNotEmpty()) TextButton({ m.edit(text = msg.text, citations = msg.citations) }) { Text("Wiki に保存") }
                HorizontalDivider()
            }
            Composer(m, r.context)
        }
    }
}

@Composable
internal fun Composer(m: ReaderModel, context: String) {
    val r = m.reading
    val a = m.article
    val selectedProvider = r.provider ?: m.chatProvider(context)
    val providers = m.data.settings.providers
    if (providers.isEmpty()) {
        Note("「設定」の「AI プロバイダー」で接続先を確認してください。")
        return
    }
    val compare = m.data.articles.find { it.id == r.compareId }
    val options = buildList {
        if (a != null) add("article" to if (r.selection != null) "選択範囲" else "この記事")
        if (a != null && compare != null) add("compare" to "前の記事と比較")
        add("results" to "現在の一覧")
        if (r.issueId != null) add("issue" to "定時便")
        if (r.editor?.pageId != null) add("page" to "Wiki")
    }
    val scope = if (r.page == "library") "article" else context
    val ids = when (scope) {
        "article" -> listOfNotNull(a?.id)
        "compare" -> listOfNotNull(a?.id, compare?.id)
        "results" -> m.data.filtered(r).take(50).map { it.id }
        else -> emptyList()
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Space.sm)) {
        if (r.page != "library") Choices(options, scope) { m.update(r.copy(context = it, provider = if (r.thread != null) r.provider else m.chatProvider(it))) }
        when (scope) {
            "article" -> a?.let { Note(r.selection?.quote(it) ?: it.title) }
            "compare" -> Note("${a?.title} / ${compare?.title}")
            "results" -> Note("現在の並びの先頭 ${ids.size} 件（最大 50 件）")
            "issue" -> Note(m.data.issues.find { it.id == r.issueId }?.title.orEmpty())
            "page" -> Note(r.editor?.title.orEmpty())
        }
        TextButton({ m.navigate("research") }) { Text("ライブラリ全体から探す"); KeyHint("Q") }
        Section("接続先")
        Choices(providers.map { it to m.data.settings.ai.label(if (scope == "article") "article" else "library", it) }, selectedProvider) {
            if (it != selectedProvider) m.update(r.copy(provider = it, thread = null))
        }
        Note("質問と対象の資料を選択した接続先に送ります。切り替えると新しい対話を開始します。")
        Field("質問", r.draft, { m.update(r.copy(draft = it)) }, 2)
        Button({
            if (m.reading.page == "library") m.chat("article")
            m.ask(ids)
        }, enabled = r.draft.isNotBlank() && selectedProvider in providers && m.busy == 0 &&
            (ids.isNotEmpty() || scope in listOf("page", "issue"))) { Text("質問を送信") }
    }
}

@Composable
internal fun Wiki(m: ReaderModel) {
    var query by rememberSaveable { mutableStateOf("") }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { it?.let { m.export(it, true) } }
    Screen("Wiki", m, {
        Action(Icons.Outlined.Download, "Markdown を書き出す") { save.launch("yomu-wiki.zip") }
        Action(Icons.Outlined.Add, "ページを追加") { m.edit() }
    }) {
        TextButton(m::inspectWiki) { Text("孤立や出典切れを調べる") }
        m.audit?.let { audit ->
            val issues = audit.filter { it.orphan || it.missing.isNotEmpty() || it.invalid.isNotEmpty() }
            Note("確認が必要なページ ${issues.size} 件")
            issues.forEach { issue ->
                val page = m.data.pages.find { it.id == issue.id }
                if (page != null) {
                    TextButton({ m.edit(page) }) { Text(page.title) }
                    if (issue.orphan) Note("他のページとつながっていません")
                    if (issue.invalid.isNotEmpty()) Note("出典切れ ${issue.invalid.size} 件")
                    if (issue.missing.isNotEmpty()) Note("リンク先なし ・ " + issue.missing.joinToString("、"))
                }
            }
        }
        if (m.reading.editor != null) TextButton({ m.navigate("edit") }) { Text("下書きに戻る") }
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
        Field("ページを検索", query, { query = it })
        if (m.data.pages.isEmpty()) Note("記事の本文や回答を選んで、出典を残したまま Wiki を作成できます。")
        m.data.pages.filter { normalize(query) in normalize(it.title + "\n" + it.markdown) }.sortedBy { it.title }.forEach { p ->
            LinkRow(Icons.AutoMirrored.Outlined.MenuBook, p.title, count = "v${p.version}") { m.edit(p) }
            Note(p.markdown.take(160))
        }
    }
}

@Composable
internal fun WikiEditor(m: ReaderModel) {
    val r = m.reading
    val e = r.editor ?: return
    val existing = m.data.pages.firstOrNull { it.id == e.pageId }
    var undo by remember { mutableStateOf(false) }
    fun set(next: Editor) = m.update(m.reading.copy(editor = next))
    Screen(if (existing == null) "ページを作成" else "第${e.base}版を編集", m, {
        if (existing != null) Action(Icons.AutoMirrored.Outlined.Chat, "このページに質問") { m.chat("page") }
    }) {
        if (existing != null && e.base != existing.version) {
            Text("別の端末で第${existing.version}版に更新されています。下書きを確認してください。", color = colors.error)
            Text(existing.markdown)
            TextButton({ set(e.copy(base = existing.version, citations = (existing.citations + e.citations).distinct())) }) { Text("この版を元に再提案") }
        }
        Field("ページ名", e.title, { set(e.copy(title = it)) })
        if (existing == null && m.data.pages.isNotEmpty()) {
            var merge by rememberSaveable { mutableStateOf(false) }
            TextButton({ merge = !merge }) { Text("既存ページに追記する") }
            if (merge) m.data.pages.forEach { p ->
                TextButton({ set(Editor(p.title, p.markdown + "\n\n" + e.markdown, (p.citations + e.citations).distinct(), p.id, p.version)) }) { Text(p.title) }
            }
        }
        Field("Markdown", e.markdown, { set(e.copy(markdown = it)) }, 7)
        Note("[[ページ名]] で関連ページをつなげます。")
        References(m, e.citations)
        if (existing?.backlinks?.isNotEmpty() == true) {
            Section("このページへのリンク")
            existing.backlinks.forEach { id ->
                val page = m.data.pages.find { it.id == id || it.title == id }
                TextButton({ m.edit(page) }, enabled = page != null) { Text(page?.title ?: id) }
            }
        }
        Button({ m.propose(e) }, enabled = e.title.isNotBlank() && e.markdown.isNotBlank() && m.busy == 0 &&
            (existing == null || existing.version == e.base)) { Text("差分を確認") }
        val ids = e.citations.map { it.articleId }.distinct()
        if (ids.isNotEmpty() && m.data.settings.providers.isNotEmpty()) {
            Section("AI で統合する")
            Note("出典の最新の本文と既存ページを送信します。編集中の下書きは残ります。")
            var provider by rememberSaveable(m.preferred("wiki")) { mutableStateOf(m.preferred("wiki")) }
            Choices(m.data.settings.providers.map { it to m.data.settings.ai.label("wiki", it) }, provider) { provider = it }
            OutlinedButton({ provider?.let { m.generate(e, it, ids) } },
                enabled = e.title.isNotBlank() && m.busy == 0 && ids.size <= 50 && provider in m.data.settings.providers) {
                Text("提案を作成（${ids.size} 記事）")
            }
        }
        if (existing != null && existing.version > 1) TextButton({ undo = true }) { Text("直前の変更を取り消す") }
    }
    if (undo) Confirm("変更を取り消す", "前の内容を新しい版として保存します。", "取り消す", { undo = false }) {
        m.post("/undo", json("pageId" to e.pageId, "base" to e.base))
        m.update(r.copy(page = "wiki", editor = null))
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
    Screen("ハイライト", m) {
        Field("引用、注釈、記事名、タグで検索",query,{ query = it })
        if (tags.isNotEmpty()) Choices(listOf("" to "すべて") + tags.map { it to "#$it" },tag) { tag = it }
        if (entries.isEmpty()) Note("記事の本文を選んでハイライトを追加できます。")
        for ((a,h) in entries) {
            val names = (a.tags + h.tags).distinct()
            val haystack = (listOf(a.title,a.source,h.quote,h.note) + names).joinToString(" ")
            if (tag.isNotEmpty() && tag !in names || normalize(query) !in normalize(haystack)) continue
            HorizontalDivider()
            Note(a.title)
            TextButton({ m.cite(a.id,h.revision,h.paragraph) }) { Text(h.quote) }
            if (h.note.isNotBlank()) Text(h.note)
            Note(names.joinToString(" ") { "#$it" })
            TextButton({ m.update(m.reading.copy(page = "annotation", annotation = h, markTarget = a.id,returnTo="notes")) }) {
                Text("注釈とタグを編集")
            }
        }
    }
}

@Composable
internal fun AnnotationEditor(m: ReaderModel) {
    val h = m.reading.annotation ?: return
    val article = m.data.articles.find { it.id == m.reading.markTarget } ?: return
    var note by rememberSaveable(h.id) { mutableStateOf(h.note) }
    var tags by rememberSaveable(h.id) { mutableStateOf(h.tags.joinToString(" ")) }
    val names = tags.split(Regex("[\\s,、　]+")).filter { it.isNotEmpty() }.distinct()
    Screen("ハイライトと注釈",m) {
        Note(article.title)
        Text(h.quote)
        Field("注釈",note,{ note = it },3)
        Field("タグをスペースで区切る",tags,{ tags = it })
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
    var provider by rememberSaveable(m.preferred("library")) { mutableStateOf(m.preferred("library")) }
    val providers = m.data.settings.providers
    var selected by rememberSaveable(refs) { mutableStateOf(refs.orEmpty().map { it.articleId }) }
    Screen("ライブラリに質問",m) {
        Field("質問",r.question,{ m.update(r.copy(question = it,evidence = null,answer = null)) },2)
        when {
            r.answer != null -> {
                Text(r.answer.text)
                References(m,r.answer.citations)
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
                if (providers.isEmpty()) Note("「設定」の「AI プロバイダー」を確認してください。")
                Choices(providers.map { it to providerLabel(it) }, provider) { provider = it }
                Button({ provider?.let { m.askLibrary(refs.filter { it.articleId in selected }, it) } },
                    enabled = selected.isNotEmpty() && provider in providers && m.busy == 0) { Text("選んだ資料で質問") }
            }
        }
    }
}
