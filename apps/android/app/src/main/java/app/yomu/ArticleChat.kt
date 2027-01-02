package app.yomu

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.input.key.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.text.selection.SelectionContainer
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

// Reserve at least 359dp of reading space next to a 320dp side panel.
// A separating hinge fixes the two widths, so neither pane may cross it.
internal fun articleSidebarWidth(width: Dp, fontScale: Float, hingeStart: Dp? = null, hingeEnd: Dp = 0.dp): Dp? {
    val scale = fontScale.coerceAtLeast(1f)
    if (hingeStart != null) {
        return (width - hingeEnd).takeIf { hingeStart >= 320.dp * scale && it >= 320.dp * scale }
    }
    if (width < 680.dp * scale) return null
    return (width * .38f).coerceIn(320.dp * scale, 420.dp * scale)
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun ArticleQuestionSheet(m: ReaderModel, article: Article) {
    ModalBottomSheet(onDismissRequest = m::back, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface) {
        val height = if (WindowInsets.isImeVisible) 1f else .64f
        ArticleChat(m, article, Modifier.fillMaxWidth().imePadding().fillMaxHeight(height), docked = false)
    }
}

internal val Message.sources: List<Citation>
    get() = if (role == "assistant" && !pending) citations.distinctBy { Triple(it.articleId, it.revision, it.paragraph) } else emptyList()

@Composable
internal fun References(m: ReaderModel, refs: List<Citation>, keepChat: Boolean = false) {
    val titles = remember(m.data.articles, refs) {
        val ids = refs.mapTo(hashSetOf()) { it.articleId }
        m.data.articles.filter { it.id in ids }.associate { it.id to it.title }
    }
    val multiple = refs.any { it.articleId != refs.first().articleId }
    refs.forEach { c ->
        Row(Modifier.fillMaxWidth().clickable { m.cite(c.articleId, c.revision, c.paragraph, keepChat) }
            .heightIn(min = ReaderSize.androidTouch).padding(vertical = Space.sm),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
            Column(Modifier.weight(1f)) {
                val title = if (multiple || c.articleId != m.article?.id) titles[c.articleId] else null
                Text(listOfNotNull(title, "段落 ${c.paragraph + 1}").joinToString(" · "), color = colors.onSurfaceVariant,
                    fontSize = ReaderType.meta, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(c.quote.trim(), lineHeight = 21.sp, fontSize = ReaderType.summary, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Icon(Glyph.ChevronRight, "本文へ移動", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        }
    }
}

private val heading = Regex("^#{1,6} +")
private val listItem = Regex("""^(?:[-*•]|(\d{1,3})[.)、])\s+""")
private val inline = Regex("""\*\*([^*\n]+)\*\*|`([^`\n]+)`""")

internal fun answerText(line: String) = buildAnnotatedString {
    var start = 0
    for (match in inline.findAll(line)) {
        append(line.substring(start, match.range.first))
        if (match.groups[1] != null) withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(match.groupValues[1]) }
        else withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(match.groupValues[2]) }
        start = match.range.last + 1
    }
    append(line.substring(start))
}

@Composable
private fun Answer(text: String) {
    val blocks = remember(text) { text.split("```") }
    SelectionContainer {
        Column(verticalArrangement = Arrangement.spacedBy(Space.md)) {
            blocks.forEachIndexed { i, block ->
                if (i % 2 != 0) {
                    Text(block.substringAfter('\n').trimEnd(), Modifier.fillMaxWidth()
                        .background(colors.surfaceContainer, MaterialTheme.shapes.small)
                        .horizontalScroll(rememberScrollState()).padding(Space.md), fontFamily = FontFamily.Monospace, fontSize = 14.sp)
                } else for (line in block.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }) {
                    val item = listItem.find(line)
                    val title = heading.containsMatchIn(line)
                    val content = line.drop(item?.value?.length ?: 0).replaceFirst(heading, "")
                    Row(horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                        if (item != null) Text(item.groupValues[1].let { if (it.isEmpty()) "•" else "$it." },
                            color = colors.onSurfaceVariant, lineHeight = 26.sp, fontWeight = FontWeight.Medium)
                        Text(remember(content) { answerText(content) }, Modifier.weight(1f), lineHeight = 26.sp,
                            fontSize = if (title) 17.sp else 16.sp, fontWeight = if (title) FontWeight.Bold else FontWeight.Normal)
                    }
                }
            }
        }
    }
}

@Composable
private fun Question(text: String) {
    Row(Modifier.fillMaxWidth().padding(start = Space.xl), horizontalArrangement = Arrangement.End) {
        SelectionContainer {
            Text(text, Modifier.background(colors.surfaceContainerHighest, RoundedCornerShape(18.dp, 18.dp, 5.dp, 18.dp))
                .padding(horizontal = Space.lg, vertical = Space.md), fontSize = 16.sp, lineHeight = 24.sp)
        }
    }
}

@Composable
private fun Thinking(label: String = "回答を作成中") {
    Row(Modifier.heightIn(min = 44.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.7.dp)
        Note(label)
    }
}

@Composable
private fun AgentResponse(m: ReaderModel, msg: Message, turn: AgentTurn) {
    var expanded by rememberSaveable(msg.id) { mutableStateOf(false) }
    val review = turn.state == "review"
    val expired = review && (turn.expires ?: 0) <= System.currentTimeMillis()
    if (turn.results.isNotEmpty()) return SearchResults(m, msg.text, turn)
    if (turn.details.isEmpty()) return Answer(msg.text)
    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(colors.surfaceContainer)
        .padding(Space.lg), verticalArrangement = Arrangement.spacedBy(Space.md)) {
        Text(msg.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 24.sp)
        val fold = !review && !expanded && turn.details.size > 4
        for (detail in if (fold) turn.details.take(3) else turn.details) {
            Text(detail, color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 21.sp)
        }
        if (fold) TextButton({ expanded = true }) { Text("残り ${turn.details.size - 3} 件を表示") }
        if (review && !expired) {
            HorizontalDivider()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                TextButton({ m.decideAgent(msg.id, false) }, enabled = m.busy == 0) { Text("取り消す") }
                Button({ m.decideAgent(msg.id, true) }, enabled = m.busy == 0) { Text("実行する") }
            }
        } else {
            val status = when (turn.state) {
                "review" -> "確認期限が過ぎました"
                "running" -> "登録中"
                "applied" -> "実行済み"
                "declined" -> "取り消しました"
                "failed" -> "実行できませんでした"
                else -> null
            }
            if (status != null) Note(status)
        }
    }
}

@Composable
private fun WebSources(m: ReaderModel, id: String, web: WebResearch) {
    val context = LocalContext.current
    val expanded = m.expandedSources == id
    val label = web.query?.let { "Web 検索 · $it" } ?: "参照ページ"
    Column(Modifier.fillMaxWidth().padding(top = Space.sm)
        .background(colors.surfaceContainer, RoundedCornerShape(14.dp))
        .padding(start = Space.md, end = Space.xs, top = Space.sm, bottom = Space.xs)) {
        Row(Modifier.padding(end = Space.sm), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
            Icon(Glyph.Globe, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
            Text(if (web.sources.isEmpty()) "$label · 引用なし" else label,
                color = colors.onSurfaceVariant, fontSize = 13.sp, lineHeight = 18.sp)
        }
        for (source in if (expanded) web.sources else web.sources.take(1)) {
            val url = originalUrl(source.url) ?: continue
            val saved = source.url in m.savedUrls
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Button) { externalPage(context, url, m) }
                    .padding(vertical = Space.sm), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(source.title, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 21.sp)
                        Note(url.host)
                    }
                    Icon(Glyph.ExternalLink, "ブラウザーで開く", Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
                Action(if (saved) Glyph.Saved else Glyph.Bookmark, if (saved) "保存済み" else "あとで読むに追加",
                    enabled = source.url !in m.savingSources && !saved) { m.saveSource(source.url) }
            }
        }
        if (web.sources.size > 1) {
            TextButton(onClick = { m.expandedSources = if (expanded) null else id }) {
                Text(if (expanded) "出典を閉じる" else "ほかの出典（${web.sources.size - 1} 件）")
            }
        }
    }
}

@Composable
internal fun ChatMessage(m: ReaderModel, msg: Message, docked: Boolean) {
    if (msg.role == "user") return Question(msg.text)
    if (msg.pending) return Thinking(msg.text.takeIf { it.endsWith("中") } ?: "回答を作成中")
    if (msg.agent != null && msg.web == null) return AgentResponse(m, msg, msg.agent)
    val refs = remember(msg) { msg.sources }
    val context = LocalContext.current
    var expanded by rememberSaveable(msg.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Answer(msg.text)
        msg.web?.let { WebSources(m, msg.id, it) }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (refs.isNotEmpty()) {
                Row(Modifier.weight(1f).heightIn(min = 48.dp).clickable { expanded = !expanded }
                    .semantics { stateDescription = if (expanded) "表示中" else "折りたたみ中" },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.xs)) {
                    Note("出典 ${refs.size} 件")
                    Icon(if (expanded) Glyph.ChevronUp else Glyph.ChevronDown, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                }
            } else Spacer(Modifier.weight(1f))
            if (m.reading.context == "article" && msg.text.isNotBlank()) m.article?.let { article ->
                Action(Glyph.NotebookPen, "回答をメモに追加") { m.memo(article, msg.text, "ai") }
            }
            Action(Glyph.Copy, "回答をコピー") {
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("回答", msg.text))
                if (android.os.Build.VERSION.SDK_INT < 33) m.notice = "回答をコピーしました"
            }
        }
        if (expanded) References(m, refs, docked)
    }
}

@Composable
internal fun Chat(m: ReaderModel) = Conversation(m, m.article, Modifier.widthIn(max = 760.dp).fillMaxSize().imePadding(), false, true)

@Composable
internal fun ArticleChat(m: ReaderModel, article: Article, modifier: Modifier, docked: Boolean) =
    Conversation(m, article, modifier, docked, false)

@Composable
private fun Conversation(m: ReaderModel, article: Article?, modifier: Modifier, docked: Boolean, full: Boolean) {
    val r = m.reading
    val messages = remember(m.data.messages, r.thread) {
        m.data.messages.filter { it.thread == r.thread }.sortedWith(compareBy<Message> { it.at }.thenBy { it.role != "user" })
    }
    val outgoing = m.sending?.takeIf { it.thread == r.thread && it.context == r.context && it.articleId == r.articleId }
    val pending = messages.lastOrNull()?.pending == true
    val ids = chatIds(m, r.context)
    val keyboard = LocalSoftwareKeyboardController.current
    val canAsk = m.sending == null && m.chatProvider(r.context) != null && r.hasChatSource(ids)
    var history by rememberSaveable { mutableStateOf(false) }
    val scope = when (r.context) {
        "agent" -> "AI アシスタント"
        "article" -> if(m.article?.episode!=null) "番組に質問" else "記事に質問"
        "issue" -> "朝のブリーフィングに質問"
        "compare" -> "記事を比較"
        else -> "一覧に質問"
    }
    Column(modifier.background(colors.surface)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = Space.lg, end = Space.xs), verticalAlignment = Alignment.CenterVertically) {
            Icon(Glyph.Sparkles, null, Modifier.size(20.dp), tint = colors.primary)
            Text(if (history) "会話履歴" else scope, Modifier.weight(1f).padding(start = Space.sm), fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            if (full) Action(Glyph.RotateCcwClock, "会話履歴") { history = !history }
            else Action(Glyph.Maximize2, "全画面で開く") { m.update(r.copy(page = "chat")) }
            Action(Glyph.SquarePen, "新しい会話", enabled = outgoing == null) {
                m.update(r.copy(thread = null, selection = null).withChatDraft(""))
                history = false
            }
            Action(Glyph.X, "閉じる", onClick = m::back)
        }
        HorizontalDivider()
        if (history) {
            val groups = remember(m.data.messages) { m.data.messages.sortedBy { it.at }.groupBy { it.thread }.values.sortedByDescending { it.last().at } }
            LazyColumn(Modifier.fillMaxWidth().weight(1f), contentPadding = PaddingValues(Space.md)) {
                if (groups.isEmpty()) item { Note("まだ会話がありません") }
                items(groups, key = { it.first().thread }) { group ->
                    val first = group.first()
                    LinkRow(Glyph.RotateCcwClock, first.text, first.thread == r.thread) {
                        history = false
                        val context = when {
                            first.agent != null -> "agent"
                            r.context == "agent" -> "results"
                            else -> r.context
                        }
                        m.update(r.copy(thread = first.thread, context = context, selection = null).withChatDraft(""))
                    }
                }
            }
            return@Column
        }
        val scroll = rememberLazyListState()
        // A long answer must start at its first line. Never jump to its footnotes on completion.
        val last = messages.lastOrNull()?.id
        var displayed by rememberSaveable(r.thread) { mutableStateOf<String?>(null) }
        LaunchedEffect(r.thread, last, outgoing != null) {
            if (outgoing == null && displayed == last) return@LaunchedEffect
            displayed = last
            if (outgoing != null) scroll.scrollToItem(messages.size)
            else if (messages.isNotEmpty()) scroll.scrollToItem((messages.lastIndex - 1).coerceAtLeast(0))
        }
        LazyColumn(Modifier.fillMaxWidth().weight(1f), state = scroll, contentPadding = PaddingValues(Space.lg),
            verticalArrangement = Arrangement.spacedBy(Space.lg)) {
            if (r.thread == null && messages.isEmpty() && outgoing == null) {
                val questions = if (r.context == "article" && r.selection == null)
                    (article?.rss ?: article?.reading?.brief)?.questions.orEmpty() else emptyList()
                if (r.context == "agent") item {
                    Column(verticalArrangement = Arrangement.spacedBy(Space.sm)) {
                        Text("ライブラリを整理する", fontWeight = FontWeight.Bold, fontSize = 22.sp)
                        Note("記事を探したり、URL を登録したり、設定を変えられます。変更前に内容を確認できます。")
                    }
                }
                val suggestions = if (r.context == "agent") listOf("未読の記事を探して", "いまの設定を教えて", "朝のブリーフィングを 08:00 に変更して")
                else if (r.context == "article" && r.selection != null) listOf("ここはどういう意味？", "具体例を挙げて説明して", "やさしく言い換えて")
                else questions.ifEmpty { listOf("要点を3つにまとめて", "具体例を挙げて説明して", "どんな根拠がある？") }
                items(suggestions.take(3)) { q ->
                    Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                        .clickable(enabled = canAsk, role = Role.Button, onClickLabel = "AI に送信") {
                            keyboard?.hide()
                            m.ask(ids, q)
                        }.background(colors.surfaceContainer).padding(Space.md), verticalAlignment = Alignment.CenterVertically) {
                        Text(q, Modifier.weight(1f), fontSize = ReaderType.label, lineHeight = 23.sp)
                        Icon(Glyph.ArrowUp, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                    }
                }
            }
            items(messages, key = { it.id }) { ChatMessage(m, it, docked) }
            if (outgoing != null) {
                item { Question(outgoing.chatDraft().trim()) }
                item { Thinking() }
            }
        }
        if (full && r.context != "agent") ScopePicker(m)
        Composer(m, r.context, ids, pending)
    }
}

@Composable
private fun ScopePicker(m: ReaderModel) {
    val r = m.reading
    val a = m.article
    val options = buildList {
        if (a != null) add("article" to a.title)
        if (a != null && r.compareId != null) add("compare" to "前の記事と比較")
        add("results" to "現在の一覧（最大50件）")
        if (r.issueId != null) add("issue" to "朝のブリーフィング")
    }
    var expanded by remember { mutableStateOf(false) }
    Box(Modifier.padding(horizontal = Space.lg)) {
        Row(Modifier.fillMaxWidth().clickable { expanded = true }.heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(options.find { it.first == r.context }?.second ?: "対象を選ぶ", Modifier.weight(1f, fill = false),
                color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = ReaderType.summary)
            Icon(Glyph.ChevronDown, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        }
        DropdownMenu(expanded, { expanded = false }) {
            options.forEach { (id, label) ->
                DropdownMenuItem(text = { Text(label) }, onClick = {
                    expanded = false
                    if (r.context != id) m.update(r.copy(context = id, thread = null, selection = null))
                })
            }
            DropdownMenuItem(text = { Text("ライブラリ全体から探す") }, onClick = { expanded = false; m.navigate("research") })
        }
    }
}

@Composable
internal fun WebSearchToggle(on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val tint = if (on) colors.primary else colors.onSurfaceVariant
    Box(Modifier.heightIn(min = 52.dp)
        .toggleable(value = on, role = Role.Switch, enabled = enabled, onValueChange = onChange)
        .semantics { contentDescription = "Web 検索" }
        .padding(start = Space.sm, end = Space.xs), contentAlignment = Alignment.Center) {
        Row(Modifier.background(if (on) colors.primaryContainer else androidx.compose.ui.graphics.Color.Transparent, CircleShape)
            .padding(horizontal = Space.sm, vertical = Space.tight), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Space.xs)) {
            Icon(Glyph.Globe, null, Modifier.size(18.dp), tint = tint)
            Text("Web", color = tint, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
private fun chatIds(m: ReaderModel, context: String): List<String> {
    val r = m.reading
    val a = m.article
    return when (context) {
        "article" -> listOfNotNull(a?.id)
        "compare" -> listOfNotNull(a?.id, r.compareId)
        "results" -> remember(m.data, r.filter, r.query) { m.data.filtered(r).take(50).map { it.id } }
        else -> emptyList()
    }
}

@Composable
internal fun Composer(m: ReaderModel, context: String, ids: List<String> = chatIds(m, context), pending: Boolean = false) {
    val r = m.reading
    val a = m.article
    val busy = m.sending != null
    val agent = context == "agent"
    val maxLength = chatLimit(context)
    val draft = r.chatDraft(context)
    val sendable = draft.isNotBlank() && draft.length <= maxLength && !busy && !pending && r.hasChatSource(ids, context)
    val keyboard = LocalSoftwareKeyboardController.current
    fun send() {
        if (!sendable) return
        keyboard?.hide()
        if (r.page == "library") m.chat("article")
        m.ask(ids)
    }
    Column(Modifier.padding(start = Space.md, end = Space.md, bottom = Space.md)) {
        Column(Modifier.fillMaxWidth().background(colors.surfaceContainer, RoundedCornerShape(22.dp))
            .border(1.dp, colors.outlineVariant, RoundedCornerShape(22.dp))) composer@ {
            if (context == "article" && a != null) r.selection?.quote(a)?.let { quote ->
                Row(Modifier.fillMaxWidth().padding(start = Space.lg, top = Space.sm, end = Space.xs),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).heightIn(max = 110.dp)
                        .verticalScroll(rememberScrollState()).padding(vertical = Space.xs)) {
                        Text(if (r.selection.translation == null) "引用" else "訳文から引用",
                            color = colors.primary, fontSize = ReaderType.meta, fontWeight = FontWeight.SemiBold)
                        Text(quote, fontSize = ReaderType.summary, color = colors.onSurface)
                    }
                    Action(Glyph.X, "引用を外す") { m.update(r.copy(selection = null, thread = null)) }
                }
            }
            if (m.chatProvider(context) == null) {
                ProfileNote(m, if (context == "article") "article" else "library")
                return@composer
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                WebSearchToggle(r.webSearch, !busy && !pending) { m.update(r.copy(webSearch = it)) }
                val style = TextStyle(color = colors.onSurface, fontSize = 16.sp, lineHeight = 23.sp)
                BasicTextField(draft, { if (it.length <= maxLength) m.update(r.withChatDraft(it, context)) },
                    Modifier.weight(1f).onPreviewKeyEvent {
                        if (it.key == Key.Enter && (it.isCtrlPressed || it.isMetaPressed)) {
                            if (it.type == KeyEventType.KeyDown) send()
                            true
                        } else false
                    }.heightIn(min = 52.dp).padding(start = Space.xs)
                        .semantics { contentDescription = if (agent) "依頼を入力" else "質問を入力" },
                    enabled = !busy, maxLines = 4, textStyle = style,
                    cursorBrush = SolidColor(colors.primary), decorationBox = { field ->
                        Box(Modifier.fillMaxWidth().padding(vertical = Space.sm), contentAlignment = Alignment.CenterStart) {
                            if (draft.isEmpty()) Text(if (agent) "依頼や URL を入力" else "質問する", style = style, color = colors.onSurfaceVariant)
                            field()
                        }
                    })
                Box(Modifier.size(52.dp).clickable(enabled = sendable, role = Role.Button) { send() }, contentAlignment = Alignment.Center) {
                    Icon(Glyph.ArrowUp, if (agent) "依頼を送信" else "質問を送信", Modifier.size(36.dp).background(
                        if (sendable) colors.onSurface else colors.outlineVariant, CircleShape).padding(Space.sm),
                        tint = if (sendable) colors.surface else colors.onSurfaceVariant)
                }
            }
        }
    }
}
