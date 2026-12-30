package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import coil.compose.AsyncImage
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import java.text.NumberFormat

internal val destinations = mapOf(
    "all" to ("すべての記事" to Icons.Outlined.Inbox),
    "unread" to ("未読" to Icons.Outlined.FiberManualRecord),
    "picks" to ("ピックアップ" to Icons.Outlined.CollectionsBookmark),
    "star" to ("スター" to Icons.Outlined.StarOutline),
    "archive" to ("読了" to Icons.Outlined.Archive),
    "duplicates" to ("重複記事" to Icons.Outlined.ContentCopy),
    "later" to ("あとで読む" to Icons.Outlined.BookmarkBorder),
    "muted" to ("ミュート" to Icons.AutoMirrored.Outlined.VolumeOff)
)
private fun title(filter: String, data: Snapshot): String = destinations[filter]?.first
    ?: data.sources.find { "source:${it.id}" == filter }?.title
    ?: filter.substringAfter(':')

@Composable
internal fun Menu(m: ReaderModel) {
    val r = m.reading
    val data = m.data
    val count = remember(data.articles, data.sources) { data.filtered(Reading(filter="unread")).size }
    destinations.forEach { (key, dest) ->
        if (key == "duplicates" && data.articles.none { it.duplicateOf != null }) return@forEach
        LinkRow(dest.second, dest.first, r.filter == key && r.query.isBlank(),
            if (key == "unread") NumberFormat.getIntegerInstance().format(count) else null, jumps[key]) { m.select(key) }
    }
    HorizontalDivider(Modifier.padding(vertical = Space.sm))
    LinkRow(Icons.Outlined.EditNote, "ハイライト", shortcut = "N") { m.navigate("notes") }
    LinkRow(Icons.Outlined.QuestionAnswer, "ライブラリに質問", shortcut = "Q") { m.navigate("research") }
    LinkRow(Icons.Outlined.Schedule, "定時便") { m.navigate("issues") }
    LinkRow(Icons.AutoMirrored.Outlined.MenuBook, "Wiki", shortcut = jumps["wiki"], count = data.proposals.size.takeIf { it > 0 }?.toString()) { m.navigate("wiki") }
    LinkRow(Icons.AutoMirrored.Outlined.Chat, "対話") { m.chat(if (m.article == null) "results" else "article") }
    LinkRow(Icons.Outlined.Add, "URL を追加・購読", shortcut = "L") { m.startSubscribe() }
    LinkRow(Icons.Outlined.RssFeed, "購読の管理") { m.navigate("sources") }
    LinkRow(Icons.Outlined.Settings, "設定", count = if (m.conflicts.isNotEmpty()) "要確認" else null) { m.navigate("settings") }
    if (data.settings.searches.isNotEmpty()) {
        Section("保存した検索")
        data.settings.searches.forEach { q -> LinkRow(Icons.Outlined.Search, q, q == r.query) { m.select(query = q) } }
    }
    if (data.sources.any { !it.single }) {
        Section("購読先")
        val grouped = remember(data.sources) {
            data.sources.filterNot { it.single }.flatMap { s -> s.folderNames.ifEmpty { listOf("") }.map { it to s } }
                .groupBy({ it.first }, { it.second }).toSortedMap()
        }
        grouped.forEach { (folder, feeds) ->
            if (folder.isNotBlank()) LinkRow(Icons.Outlined.Folder, folder, r.filter == "folder:$folder") { m.select("folder:$folder") }
            feeds.forEach { s -> LinkRow(Icons.Outlined.RssFeed, s.title, r.filter == "source:${s.id}") { m.select("source:${s.id}") } }
        }
    }
    val tags = remember(data.articles) { data.articles.flatMap { it.tags }.toSortedSet() }
    if (tags.isNotEmpty()) Section("タグ")
    tags.forEach { t -> LinkRow(Icons.Outlined.Tag, t, r.filter == "tag:$t") { m.select("tag:$t") } }
    if (hasHardwareKeyboard) {
        HorizontalDivider(Modifier.padding(vertical = Space.sm))
        LinkRow(Icons.Outlined.Keyboard, "コマンド", shortcut = "Ctrl K") { m.showCommands = true }
        LinkRow(Icons.Outlined.Keyboard, "キーボード操作", shortcut = "?") { m.showKeys = true }
    }
    DebugControls(m)
}

@Composable
internal fun Library(m: ReaderModel, start: Dp, end: Dp, verticalFold: Boolean, tabletop: Boolean, chatWidth: Dp?) {
    val r = m.reading
    val list = remember(m.data.articles, m.data.sources, r.query, r.filter) { m.data.filtered(r) }
    val a = m.article
    val scale = LocalDensity.current.fontScale.coerceIn(1f, 1.55f)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val canSplit = if (verticalFold) start >= 268.dp * scale && maxWidth - end >= 300.dp * scale else maxWidth >= 680.dp * scale
        when {
            chatWidth != null && a != null -> {
                // Replace the list temporarily without changing the saved list preference.
                Row(Modifier.fillMaxSize().background(colors.surface)) {
                    Box(Modifier.weight(1f)) { ReadingPane(m, a, list, back = false) }
                    if (verticalFold) Spacer(Modifier.width(end - start)) else VerticalDivider()
                    ArticleChat(m, a, Modifier.width(chatWidth).fillMaxHeight(), docked = true)
                }
            }
            tabletop && a != null && r.detail -> {
                val top = if (start > 0.dp) start else maxHeight / 2
                Column(Modifier.fillMaxSize().background(colors.surface)) {
                    Box(Modifier.fillMaxWidth().height(top)) { ReadingPane(m, a, list, true, controls = false) }
                    Spacer(Modifier.height((end - start).coerceAtLeast(0.dp)))
                    Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Space.md)) {
                        ArticleBar(m, a, list)
                        Composer(m, "article")
                    }
                }
            }
            !canSplit || tabletop -> {
                val safe = when {
                    tabletop && start > 0.dp -> Modifier.padding(top = end)
                    verticalFold && start > maxWidth - end -> Modifier.padding(end = maxWidth - start)
                    verticalFold -> Modifier.padding(start = end)
                    else -> Modifier
                }
                Box(safe.fillMaxSize()) {
                    if (a != null && r.detail) ReadingPane(m, a, list, true)
                    else Headlines(m, list, true)
                }
            }
            else -> {
                val hidden = r.listHidden && r.detail && a != null
                val sidebar = !verticalFold && maxWidth >= 1080.dp * scale
                Row(Modifier.fillMaxSize()) {
                    if (sidebar && !hidden) {
                        Column(Modifier.width(224.dp * scale).fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = Space.md)) {
                            YomuBrand(Modifier.heightIn(min = 56.dp).padding(horizontal = Space.md))
                            Menu(m)
                        }
                        VerticalDivider()
                    }
                    val width = if (verticalFold) start else (this@BoxWithConstraints.maxWidth * .38f).coerceIn(312.dp * scale, 372.dp * scale)
                    if (!hidden) {
                        Box(Modifier.width(width).fillMaxHeight()) { Headlines(m, list, !sidebar) }
                        if (verticalFold) Spacer(Modifier.width(end - start)) else VerticalDivider()
                    } else if (verticalFold && end > start) {
                        // Never lay out text across an occluding hinge.
                        Spacer(Modifier.width(end))
                    }
                    Box(Modifier.weight(1f).fillMaxHeight().background(colors.surface), contentAlignment = Alignment.Center) {
                        if (a != null) ReadingPane(m, a, list, false, listHidden = hidden)
                        else if (list.isNotEmpty()) Note("左の一覧から記事を選択")
                        else TextButton({ m.startSubscribe(feed = true) }) { Text("サイトを購読") }
                    }
                }
            }
        }
    }
}

@Composable
private fun Headlines(m: ReaderModel, list: List<Article>, showMenu: Boolean) {
    val r = m.reading
    val sources = remember(m.data.sources) { m.data.sources.associateBy { it.id } }
    var markAll by remember { mutableStateOf<List<Article>?>(null) }
    var search by rememberSaveable(r.filter) { mutableStateOf(r.query.isNotEmpty()) }
    val focus = remember { FocusRequester() }
    markAll?.let { captured ->
        Confirm("まとめて既読にする", "表示中の未読記事 ${captured.size} 件を既読にします。", "既読にする", { markAll = null }) {
            m.markRead(captured)
        }
    }
    Column(Modifier.fillMaxSize().background(colors.surfaceContainer)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Space.xs), verticalAlignment = Alignment.CenterVertically) {
            if (showMenu) Action(Icons.Outlined.Menu, "ライブラリ") { m.navigate("menu") }
            Text(if (r.filter == "all") "すべて" else title(r.filter, m.data), Modifier.weight(1f).padding(start = if (showMenu) 0.dp else 12.dp),
                maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            if (r.filter == "later") Action(Icons.Outlined.Add, "URL を追加", shortcut = "L") { m.startSubscribe() }
            Action(Icons.Outlined.Search, "検索", shortcut = "/") { search = !search; if (!search) m.select(r.filter) }
            if (r.filter != "later") Action(Icons.Outlined.Add, "購読を追加") { m.startSubscribe(feed = true) }
            SyncAction(m)
        }
        if (search || r.query.isNotEmpty() || m.searchRequested) {
            LaunchedEffect(m.searchRequested) {
                if (m.searchRequested) {
                    search = true
                    focus.requestFocus()
                    m.searchRequested = false
                }
            }
            DisposableEffect(m) { onDispose { m.editingText = false } }
            val q = r.query.trim()
            val saved = q in m.data.settings.searches
            OutlinedTextField(r.query, { m.select(r.filter, it.take(300)) }, Modifier.fillMaxWidth()
                .focusRequester(focus).onFocusChanged { m.editingText = it.hasFocus }
                .padding(horizontal = Space.md, vertical = Space.xs),
                placeholder = { Text("本文・見出しを検索") }, singleLine = true, trailingIcon = {
                    Action(if (saved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                        if (saved) "保存した検索を削除" else "検索を保存", enabled = q.isNotEmpty()) {
                        val searches = m.data.settings.searches.let { if (saved) it - q else it + q }
                        m.settings(json("searches" to wire.encodeToJsonElement(searches)))
                    }
                })
        }
        HorizontalDivider()
        if (list.isEmpty()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Space.xl), horizontalAlignment = Alignment.CenterHorizontally) {
                Spacer(Modifier.height(50.dp))
                Icon(Icons.AutoMirrored.Outlined.Article, null, Modifier.size(40.dp), tint = colors.onSurfaceVariant)
                Section(if (r.query.isNotBlank()) "該当する記事はありません" else "記事はありません")
                if (r.filter == "all" && r.query.isBlank()) TextButton({ m.startSubscribe(feed = true) }) { Text("購読を追加") }
                else TextButton({ m.select() }) { Text("すべての記事へ") }
            }
        } else key(r.filter, r.query) {
            val initial = remember { list.indexOfFirst { it.id == r.firstId }.coerceAtLeast(0) }
            val scroll = rememberLazyListState(initial, r.firstOffset)
            LaunchedEffect(scroll, list) {
                snapshotFlow { scroll.firstVisibleItemIndex to scroll.firstVisibleItemScrollOffset }.collect { (i, offset) ->
                    val id = list.getOrNull(i)?.id
                    if (id != m.reading.firstId || offset != m.reading.firstOffset)
                        m.update(m.reading.copy(firstId = id, firstOffset = offset))
                }
            }
            LazyColumn(Modifier.weight(1f), state = scroll) {
                items(list, key = { it.id }) { a ->
                    Headline(m, a, sources[a.sourceId], a.id == r.articleId, r.images) { m.open(a) }
                }
            }
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(horizontal = Space.md), verticalAlignment = Alignment.CenterVertically) {
                Text("${NumberFormat.getIntegerInstance().format(list.size)} 件", Modifier.weight(1f), fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                Action(Icons.Outlined.DoneAll, "表示中を既読にする") {
                    markAll = list.filterNot { it.read }
                }
                Action(Icons.AutoMirrored.Outlined.Chat, "表示中の記事に質問") { m.chat("results") }
                Action(Icons.Outlined.Schedule, "定時便") { m.navigate("issues") }
                Action(Icons.AutoMirrored.Outlined.MenuBook, "Wiki") { m.navigate("wiki") }
            }
        }
    }
}

@Composable
private fun ListToggle(hidden: Boolean, toggle: () -> Unit) {
    val label = if (hidden) "記事一覧を表示" else "記事一覧を畳む"
    val tint = colors.onSurfaceVariant
    IconButton(onClick = toggle, modifier = Modifier.size(ReaderSize.androidTouch)) {
        Canvas(Modifier.size(22.dp).semantics { contentDescription = label }) {
            val line = 1.6.dp.toPx()
            drawRoundRect(tint, Offset(1.dp.toPx(), 3.dp.toPx()), Size(20.dp.toPx(), 16.dp.toPx()),
                CornerRadius(2.dp.toPx()), style = Stroke(line))
            drawLine(tint, Offset(7.dp.toPx(), 3.dp.toPx()), Offset(7.dp.toPx(), 19.dp.toPx()), line)
            val point = Offset((if (hidden) 16 else 12).dp.toPx(), 11.dp.toPx())
            val base = (if (hidden) 12 else 16).dp.toPx()
            drawLine(tint, Offset(base, 7.5.dp.toPx()), point, line)
            drawLine(tint, Offset(base, 14.5.dp.toPx()), point, line)
        }
    }
}

@Composable
private fun SyncAction(m: ReaderModel) {
    val conflicts = m.conflicts.size
    val label = when {
        conflicts > 0 -> "競合 ${conflicts}件を確認"
        m.offline -> "オフライン ・ 未送信 ${m.pending}件を同期"
        m.pending > 0 -> "未送信 ${m.pending}件を同期"
        else -> "同期"
    }
    Box {
        Action(when {
            conflicts > 0 -> Icons.Outlined.SyncProblem
            m.offline -> Icons.Outlined.CloudOff
            else -> Icons.Outlined.Sync
        }, label, if (conflicts > 0 || m.offline) colors.primary else colors.onSurfaceVariant) {
            if (conflicts > 0) m.navigate("conflicts") else m.sync()
        }
        if ((m.offline && m.pending > 0) || conflicts > 0) {
            Badge(Modifier.align(Alignment.TopEnd)) {
                val n = if (conflicts > 0) conflicts else m.pending
                Text(if (n > 99) "99+" else n.toString())
            }
        }
    }
}

@Composable
private fun Photo(m: ReaderModel, path: String, modifier: Modifier) {
    var failed by remember(path) { mutableStateOf(false) }
    if (failed) Spacer(modifier) else {
        val request = remember(path, m.deviceId) { m.image(path) }
        AsyncImage(request, null, imageLoader = m.images, modifier = modifier,
            contentScale = ContentScale.Crop, onError = { failed = true })
    }
}

@Composable
private fun ArticleMeta(m: ReaderModel, a: Article, source: Source?, images: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
        Box(Modifier.size(7.dp)) {
            if (!a.read) Box(Modifier.fillMaxSize().background(colors.primary, CircleShape))
        }
        if (images && source?.icon != null) {
            val icon by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, source.id, source.icon, m.deviceId) {
                value = m.sourceIcon(source)
            }
            Box(Modifier.size(17.dp).clip(RoundedCornerShape(Radius.small))) {
                icon?.let { Image(it, null, Modifier.fillMaxSize()) }
            }
        }
        else Icon(Icons.Outlined.RssFeed, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        Text(a.source, Modifier.weight(1f), color = colors.onSurfaceVariant, fontSize = ReaderType.meta,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (a.level == "star") Icon(Icons.Filled.Star, "スター", Modifier.size(16.dp), tint = colors.tertiary)
        if (a.level == "highlight") Icon(Icons.Filled.BorderColor, "強調", Modifier.size(16.dp), tint = colors.tertiary)
        if (a.saved) Icon(Icons.Filled.Bookmark, "保存済み", Modifier.size(16.dp), tint = colors.primary)
        Text(stamp(a.published, true), fontSize = 12.sp, color = colors.onSurfaceVariant)
    }
}

private fun Article.excerpt(): String? {
    val text = (rss?.summary ?: reading?.brief?.summary ?: paragraphs.firstOrNull())?.trimStart()?.take(161) ?: return null
    val sentences = java.text.BreakIterator.getSentenceInstance(java.util.Locale.JAPANESE)
    sentences.setText(text)
    val end = sentences.next()
    return if (end in 1..160) text.take(end).trim().ifBlank { null } else null
}

@Composable
private fun Headline(m: ReaderModel, a: Article, source: Source?, selected: Boolean, images: Boolean, open: () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.row)).background(if (selected) colors.surface else Color.Transparent).clickable(onClick = open)) {
        Column(Modifier.padding(Space.lg), verticalArrangement = Arrangement.spacedBy(Space.tight)) {
            ArticleMeta(m, a, source, images)
            Row(horizontalArrangement = Arrangement.spacedBy(Space.md)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.tight)) {
                    a.reading?.score?.takeIf { a.saved }?.let {
                        Text("自動で追加 · ${it}点", color = colors.primary, fontSize = ReaderType.meta)
                    }
                    Text(a.title.ifBlank { "無題" }, style = LocalTextStyle.current.copy(lineBreak = LineBreak.Heading), fontSize = ReaderType.headline, lineHeight = 23.sp,
                        fontWeight = if (a.read) FontWeight.Medium else FontWeight.Bold)
                    val excerpt = a.saveNote?.let { "メモ · $it" } ?: remember(a.paragraphs, a.rss?.summary, a.reading?.brief?.summary) { a.excerpt() }
                    if (excerpt != null || a.paragraphs.isNotEmpty()) {
                        Text(excerpt ?: a.paragraphs.first().take(161), fontSize = ReaderType.summary, lineHeight = 21.sp,
                            minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis, color = colors.onSurfaceVariant)
                    }
                }
                if (images && a.image != null) Photo(m, "article/${a.id}", Modifier.size(68.dp).clip(RoundedCornerShape(Radius.control)))
            }
        }
        HorizontalDivider(Modifier.padding(start = Space.lg))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ReadingPane(m: ReaderModel, a: Article, list: List<Article>, back: Boolean, controls: Boolean = true, listHidden: Boolean? = null) {
    val original = remember(a.url) { originalUrl(a.url) }
    val title = a.title.ifBlank { "無題" }
    val web = m.showingOriginal && original != null
    // Keep the LazyColumn mounted to preserve the exact scroll offset even
    // inside a photo or an expanded transcript with no paragraph coordinate.
    Box(Modifier.fillMaxSize()) {
        val hidden = if (web) Modifier.clearAndSetSemantics {} else Modifier
        Column(hidden.fillMaxSize().background(colors.surface)) {
            ReaderContent(m, a, list, title, back, controls, listHidden, original != null)
        }
        if (web && original != null) Surface(Modifier.fillMaxSize(), color = colors.surface) {
            OriginalPage(title, original, m) { m.showingOriginal = false }
        }
    }
    if (m.adjusting) Adjust(m, a) { m.adjusting = false }
}

@Composable
private fun ColumnScope.ReaderContent(m: ReaderModel, a: Article, list: List<Article>, title: String, back: Boolean,
                                      controls: Boolean, listHidden: Boolean?, hasOriginal: Boolean) {
    val latest = m.data.articles.find { it.id == a.id }
    Header(title, if (back) m::back else null, leading = if (listHidden == null) null else ({
        ListToggle(listHidden) {
            m.update(m.reading.copy(detail = true, listHidden = !listHidden))
        }
    })) {
        Action(if (a.read) Icons.Outlined.MarkEmailUnread else Icons.Outlined.Drafts,
            if (a.read) "未読に戻す" else "既読にする", shortcut = "M") { m.change(a, "read", JsonPrimitive(!a.read)) }
        val star = a.level == "star"
        Action(if (star) Icons.Filled.Star else Icons.Outlined.StarOutline, if (star) "スターを外す" else "スターを付ける",
            if (star) colors.tertiary else colors.onSurfaceVariant, shortcut = "F") {
            m.change(a, "manual", JsonPrimitive(if (star) "off" else "star"))
        }
        ArticleMenu(m, a, latest?.revision == a.revision)
        Action(Icons.Outlined.Language, "元のページを表示", enabled = hasOriginal) { m.showingOriginal = true }
    }
    HorizontalDivider()
    if (latest != null && latest.revision != a.revision) {
        LaunchedEffect(latest.revision) {
            if (latest.content == "full" && a.content in setOf("partial","queued","fetching") && latest.revision == a.revision + 1) m.open(latest,exact = true)
        }
        TextButton({ m.open(latest,exact = true) }) { Text("第${a.revision}版を表示中 ・ 最新版を開く") }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
        val scale = LocalDensity.current.fontScale
        val parallel = m.translation.mode == '2' && maxWidth >= 640.dp * scale.coerceAtLeast(1f)
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (m.translation.visible) TranslationStatus(m, a.paragraphs.size, parallel)
            key(a.id, a.revision, this@BoxWithConstraints.maxWidth, scale, parallel) { Body(m, a, parallel) }
        }
    }
    if (controls) ArticleBar(m, a, list)
}

@Composable
private fun Body(m: ReaderModel, a: Article, parallel: Boolean) {
    val r = m.reading
    val anchor = remember { r.paragraph.coerceIn(-1, a.paragraphs.lastIndex) }
    val offset = remember { r.offset }
    val rows = remember(a.inserts, r.images) { ArticleRows(a, r.images) }
    val scroll = remember(rows) { LazyListState(rows.rowFor(anchor)) }
    val layouts = remember { mutableStateMapOf<Int, TextLayoutResult>() }
    val headers = remember { mutableMapOf<Int, Int>() }
    LaunchedEffect(scroll) {
        m.citationJumps.collect { paragraph ->
            scroll.scrollToItem(rows.rowFor(paragraph))
            m.progress(a, paragraph, 0)
        }
    }
    LaunchedEffect(scroll) {
        if (anchor >= 0 && offset > 0) {
            val layout = snapshotFlow { layouts[anchor] }.filterNotNull().first()
            val line = layout.getLineForOffset(offset.coerceAtMost(layout.layoutInput.text.length))
            scroll.scrollToItem(rows.rowFor(anchor), headers.getOrDefault(anchor, 0) + layout.getLineTop(line).toInt())
        }
        // Reflow can move the first character within a line. Only actual reading
        // gestures should publish a new position, never the restore itself.
        snapshotFlow {
            if (!scroll.isScrollInProgress) return@snapshotFlow null
            val p = rows.paragraphAt(scroll.firstVisibleItemIndex) ?: return@snapshotFlow null
            val layout = layouts[p]
            val char = layout?.getLineStart(layout.getLineForVerticalPosition((scroll.firstVisibleItemScrollOffset - headers.getOrDefault(p, 0)).coerceAtLeast(0).toFloat())) ?: 0
            p.coerceAtMost(a.paragraphs.lastIndex) to char
        }.filterNotNull().distinctUntilChanged().collect { (p, char) -> m.progress(a, p, if (m.translation.mode == '3' && a.codeLanguage(p) == null) 0 else char) }
    }
    LazyColumn(Modifier.widthIn(max = if (parallel) 1080.dp else 728.dp).fillMaxSize(), state = scroll, contentPadding = PaddingValues(bottom = 48.dp)) {
        item {
            Column(Modifier.padding(horizontal = Space.xl, vertical = Space.xl), verticalArrangement = Arrangement.spacedBy(Space.lg)) {
                Text(a.title.ifBlank { "無題" }, style = LocalTextStyle.current.copy(lineBreak = LineBreak.Heading), fontSize = 26.sp, lineHeight = 37.sp, fontWeight = FontWeight.Bold)
                Note("${a.source}  ·  ${stamp(a.published)}")
                if (a.level != "off") Text(if (a.level == "star") "★  スター" else "強調", color = colors.primary)
                a.reading?.score?.let { Note("自動で追加 ・ ${it}点") }
                a.saveNote?.let { note ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                        Icon(Icons.Outlined.EditNote, "保存メモ", Modifier.size(20.dp), tint = colors.onSurfaceVariant)
                        Note(note)
                    }
                }
                a.video?.let { v ->
                    Note(when {
                        v.starts.isEmpty() -> "字幕がないため、動画の説明を表示しています"
                        v.automatic -> "書き起こし · 自動字幕"
                        else -> "書き起こし · 公開字幕"
                    })
                }
                if (a.content == "excerpt") Note("抜粋のみ")
                if (a.content in setOf("queued","fetching")) Note("本文を取得中…")
                (a.rss ?: a.reading?.brief?.takeIf { a.saved || a.reading.revision == a.revision })?.let { brief ->
                    var expanded by rememberSaveable(a.id, a.revision) { mutableStateOf(false) }
                    val failed = brief.status == "failed"
                    val label = when {
                        expanded -> "要点を閉じる"
                        brief.translation != null -> "要点と質問 · 翻訳済み"
                        brief.status == "running" && a.rss != null -> "要点と質問 · 翻訳中"
                        else -> "要点と質問"
                    }
                    FlowRow(Modifier.fillMaxWidth().heightIn(min = ReaderSize.androidTouch),
                        verticalArrangement = Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically) {
                        if (brief.summary != null) {
                            TextButton({ expanded = !expanded }) { Text(label) }
                        } else if (!failed) {
                            Note(if (a.rss == null) "要点を準備中" else "要点と翻訳を準備中")
                        }
                        if (failed) {
                            TextButton({ m.refreshArticle(a, if (a.rss == null) "summary" else "generate") },
                                enabled = m.busy == 0) {
                                Icon(Icons.Outlined.Refresh, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(Space.sm))
                                Text(if (a.rss == null) "要点の作成を再試行" else "要点と翻訳を再試行")
                            }
                        }
                    }
                    if (expanded && brief.summary != null) {
                        brief.summary?.let { Text(it) }
                        Note(brief.topics.joinToString(" ・ "))
                        brief.questions.forEach { q ->
                            TextButton({
                                if (r.draft.isBlank()) m.update(r.copy(draft = q, thread = null, selection = null))
                                m.chat("article")
                            }) { Text(q) }
                        }
                    }
                }
                if (a.tags.isNotEmpty()) Note(a.tags.joinToString("  ") { "#$it" })
                if (r.images && a.image != null && !rows.hasPhotos) Photo(m, "article/${a.id}", Modifier.fillMaxWidth().aspectRatio(1.65f).clip(RoundedCornerShape(Radius.row)))
                if (a.paragraphs.isEmpty() && a.inserts.isEmpty() && a.video == null) Note("本文は配信元でご確認ください。")
            }
        }
        items(rows.size) { slot ->
            val row = slot + 1
            val insert = rows.insertAt(row)
            if (insert != null) {
                InlineMedia(m, a, insert)
                return@items
            }
            val index = rows.paragraphAt(row) ?: return@items
            val paragraph = a.paragraphs[index]
            val language = a.codeLanguage(index)
            val rank = a.heading(index)
            val gap = when (rank) {
                1, 2 -> Space.xl
                null -> 0.dp
                else -> Space.md
            }
            if (rank != null) {
                val pixels = with(LocalDensity.current) { gap.roundToPx() }
                SideEffect { headers[index] = pixels }
            }
            val spans = if (language == null) null else a.syntax[index.toString()]
            val palette = if (isSystemInDarkTheme()) CodePalette.dark else CodePalette.light
            val content: @Composable (String?, Boolean) -> Unit = { translated, primary ->
                val text = translated ?: paragraph
                val selection = r.selection?.takeIf {
                    it.paragraph == index && it.translation == translated && it.quote(a) != null
                }
                val marked = remember(a.highlights, a.revision, index, translated, text, spans, palette) {
                    buildAnnotatedString {
                        append(text)
                        if (spans != null) applySyntax(spans, palette)
                        for (mark in a.highlights) {
                            if (mark.matches(a.revision, index, text, translated != null)) {
                                addStyle(SpanStyle(background = Color(0x55F7C144)), mark.start, mark.start + mark.quote.length)
                            }
                        }
                    }
                }
                BasicTextField(value = TextFieldValue(marked, selection?.let { TextRange(it.start, it.end) } ?: TextRange.Zero),
                    onValueChange = {
                        val s = it.selection
                        // Focus changes during a fold must not clear the selected quote.
                        if (!s.collapsed) m.update(m.reading.copy(selection = Passage(index, s.start, s.end, translated)))
                    }, modifier = Modifier.fillMaxWidth().then(
                        if (rank != null) Modifier.semantics { heading() } else Modifier
                    ),
                    textStyle = if (language != null) TextStyle(fontFamily = FontFamily.Monospace,
                        fontSize = ReaderType.summary, lineHeight = 22.sp, color = colors.onSurface,
                        textDirection = androidx.compose.ui.text.style.TextDirection.Ltr)
                    else if (rank != null) {
                        val size = ReaderType.reading * ReaderType.headingScale[rank - 1]
                        TextStyle(fontSize = size, lineHeight = size * 1.42f, lineBreak = LineBreak.Heading,
                            fontWeight = if (rank <= 3) FontWeight.Bold else FontWeight.SemiBold, color = colors.onSurface)
                    }
                    else TextStyle(fontSize = ReaderType.reading, lineHeight = 33.sp, color = colors.onSurface),
                    readOnly = true, onTextLayout = { if (primary) layouts[index] = it })
            }
            a.video?.starts?.getOrNull(index)?.let { seconds ->
                val context = LocalContext.current
                val url = originalUrl(a.url)?.newBuilder()?.setQueryParameter("t", "${seconds}s")?.build()
                Row(Modifier.onSizeChanged { headers[index] = it.height }.padding(horizontal = Space.xl)
                    .heightIn(min = 44.dp).clickable(enabled = url != null) { url?.let { externalPage(context, it, m) } },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
                    Icon(Icons.Outlined.PlayCircleOutline, "ここから再生", Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                    Text(playbackTime(seconds), fontFamily = FontFamily.Monospace, fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                }
            }
            if (language != null) {
                ArticleCode(language, paragraph, { headers[index] = it }) { content(null, true) }
            } else TranslationPair(index, m.translation, parallel, gap, content)
            DisposableEffect(index) { onDispose { layouts.remove(index); headers.remove(index) } }
        }
        if (r.filter == "later" && a.saved) item {
            Button({ m.finishLater(a) }, Modifier.fillMaxWidth().padding(Space.xl)) {
                Text(if (m.data.filtered(r).size > 1) "読み終えて次へ" else "読み終える")
                KeyHint("E")
            }
        }
        if (a.storyId != null) item {
            val related = remember(a.storyId, m.data.articles, m.data.sources) {
                val hidden = m.data.sources.filter { it.muted || it.status == "停止" }.map { it.id }.toSet()
                m.data.articles.filter { it.storyId == a.storyId && it.sourceId != a.sourceId && !it.muted && it.sourceId !in hidden }
                    .sortedByDescending { it.published }.take(5)
            }
            if (related.isNotEmpty()) Column(Modifier.padding(horizontal = Space.xl)) {
                Note("ほかの配信元から")
                related.forEach { peer -> TextButton({ m.open(peer) }) { Text("${peer.source} ・ ${peer.title}") } }
            }
        }
    }
}


@Composable
private fun ArticleBar(m: ReaderModel, a: Article, list: List<Article>) {
    val index = list.indexOfFirst { it.id == a.id }
    val r = m.reading
    val passage = r.selection
    val quote = passage?.quote(a)
    if (quote != null) Row(Modifier.fillMaxWidth().background(colors.primaryContainer).padding(start = Space.lg),
        verticalAlignment = Alignment.CenterVertically) {
        Text(if (passage.translation != null) "訳文  $quote" else "選択中  $quote", Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Action(Icons.Outlined.EditNote, "ハイライトを追加", shortcut = "H") { m.highlight() }
        Action(Icons.Outlined.Close, "選択を解除") { m.update(r.copy(selection = null)) }
    }
    HorizontalDivider()
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceEvenly) {
        Action(Icons.Outlined.KeyboardArrowUp, "前の記事", shortcut = "K", enabled = index > 0) { m.open(list[index - 1]) }
        Action(Icons.Outlined.KeyboardArrowDown, "次の記事", shortcut = "J", enabled = index >= 0 && index < list.lastIndex) { m.open(list[index + 1]) }
        Action(if (a.saved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder, if (a.saved) "保存を解除" else "あとで読む",
            if (a.saved) colors.primary else colors.onSurfaceVariant, shortcut = "S") { m.change(a, "saved", JsonPrimitive(!a.saved)) }
        if (quote == null) Action(Icons.Outlined.EditNote, "ハイライトを追加", shortcut = "H") { m.highlight() }
        ReadingModes(m)
        val asking = r.page == "ask"
        Action(Icons.AutoMirrored.Outlined.Chat, if (asking) "対話を閉じる" else "段落を質問",
            tint = if (asking) colors.primary else colors.onSurfaceVariant, shortcut = "A") {
            if (asking) m.back() else m.askHere()
        }
        Action(Icons.AutoMirrored.Outlined.MenuBook, "Wiki へ引用") {
            val index = passage?.paragraph ?: r.paragraph.coerceAtLeast(0)
            val excerpt = quote ?: a.paragraphs.getOrNull(index)?.take(300)
            val citations = excerpt?.let { listOf(Citation(a.id, a.revision, index, it)) }.orEmpty()
            m.edit(text = excerpt?.let { "> $it\n\n" }.orEmpty(), citations = citations)
        }
    }
}

@Composable
private fun ArticleMenu(m: ReaderModel, a: Article, latest: Boolean) {
    val context = LocalContext.current
    var expanded by remember(a.id) { mutableStateOf(false) }
    var editing by rememberSaveable(a.id) { mutableStateOf(false) }
    val label = when {
        a.saveNote != null -> "保存メモを編集"
        a.saved || a.reading?.archivedAt != null -> "保存メモを追加"
        else -> "メモを付けてあとで読む"
    }
    if (editing) {
        var note by rememberSaveable(a.id) { mutableStateOf(a.saveNote.orEmpty()) }
        AlertDialog(onDismissRequest = { editing = false }, title = { Text(label) }, text = {
            OutlinedTextField(note, { note = it }, minLines = 3, maxLines = 5, isError = note.length > 1000,
                placeholder = { Text("どこで、何が気になった？") },
                supportingText = { Text("${note.length} / 1,000") })
        }, confirmButton = {
            TextButton({ m.saveWithNote(a, note); editing = false }, enabled = note.length <= 1000) { Text("保存") }
        }, dismissButton = { TextButton({ editing = false }) { Text("キャンセル") } })
    }
    val ready = latest && m.busy == 0 && a.content !in setOf("queued", "fetching")
    val preparing = (a.rss ?: a.reading?.brief)?.status in setOf("queued", "running")
    Box {
        Action(Icons.Outlined.MoreVert, "記事の操作") { expanded = true }
        DropdownMenu(expanded, { expanded = false }) {
            DropdownMenuItem(text = { Text(label) }, leadingIcon = { Icon(Icons.Outlined.EditNote, null) },
                onClick = { expanded = false; editing = true })
            DropdownMenuItem(text = { Text("評価とタグ") }, trailingIcon = { KeyHint("R") },
                leadingIcon = { Icon(Icons.Outlined.Tune, null) },
                onClick = { expanded = false; m.adjusting = true })
            originalUrl(a.url)?.let { url ->
                DropdownMenuItem(text = { Text("ブラウザーで開く") },
                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, null) },
                    onClick = { expanded = false; externalPage(context, url, m) })
            }
            if (latest) {
                HorizontalDivider()
                DropdownMenuItem(text = { Text("本文を再取得") },
                    leadingIcon = { Icon(Icons.Outlined.Refresh, null) },
                    enabled = ready && a.url.isNotBlank(),
                    onClick = { expanded = false; m.refreshArticle(a, "extract") })
                DropdownMenuItem(text = { Text("要点と翻訳を再生成") },
                    leadingIcon = { Icon(Icons.Outlined.AutoAwesome, null) },
                    enabled = ready && !preparing && a.paragraphs.isNotEmpty(),
                    onClick = { expanded = false; m.refreshArticle(a, "generate") })
            }
        }
    }
}

@Composable
private fun Adjust(m: ReaderModel, a: Article, dismiss: () -> Unit) {
    var tags by rememberSaveable { mutableStateOf(a.tags.joinToString(", ")) }
    AlertDialog(onDismissRequest = dismiss, title = { Text("この記事を調整") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Space.md)) {
            Note("${a.score} 点 ・ ${a.reason}")
            Section("スターと強調")
            Note("どちらもピックアップに表示されます。スターを付けると「スター」にも残ります。")
            Choices(listOf("inherit" to "自動", "star" to "スター", "highlight" to "強調", "off" to "なし"), a.manual) {
                m.change(a, "manual", JsonPrimitive(it))
            }
            Section("これからの記事")
            Choices(listOf("more" to "読みたい", "less" to "今は違う", "clear" to "評価を消す"), null) {
                m.change(a, "feedback", JsonPrimitive(it)); m.notice = "評価を記録しました"
            }
            Toggle("この記事をミュート", a.muted) { m.change(a, "muted", JsonPrimitive(it)) }
            Field("タグをカンマで区切る", tags, { tags = it })
            TextButton({ m.post("/history/clear", json("articleId" to a.id)); dismiss() }) { Text("この記事の評価履歴を消す") }
        }
    }, confirmButton = { TextButton({
        val values = tags.split(',', '、').map { it.trim() }.filter { it.isNotBlank() }.distinct()
        if (values.size > 50 || values.any { it.length > 100 }) {
            m.notice = "タグは各 100 文字、50 個までです"
            return@TextButton
        }
        if (values != a.tags) m.change(a, "tags", wire.encodeToJsonElement(values))
        dismiss()
    }) { Text("完了") } })
}
