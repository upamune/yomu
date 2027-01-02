package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.Role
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import java.text.NumberFormat

internal val destinations = mapOf(
    "all" to ("すべての記事" to Glyph.Inbox),
    "unread" to ("未読" to Glyph.Circle),
    "picks" to ("ピックアップ" to Glyph.Layers),
    "star" to ("スター" to Glyph.Star),
    "archive" to ("読了" to Glyph.Archive),
    "duplicates" to ("重複記事" to Glyph.Copy),
    "later" to ("あとで読む" to Glyph.Bookmark),
    "podcasts" to ("ポッドキャスト" to Glyph.Headphones),
    "muted" to ("ミュート" to Glyph.VolumeOff)
)
private fun title(filter: String, data: Snapshot): String = destinations[filter]?.first
    ?: data.sources.find { "source:${it.id}" == filter }?.title
    ?: filter.substringAfter(':')

@Composable
internal fun Menu(m: ReaderModel) {
    val r = m.reading
    val data = m.data
    val count = remember(data.articles, data.sources) { data.filtered(Reading(filter="unread")).size }
    LinkRow(Glyph.Clock, "今日", count = "朝のブリーフィング") { m.openToday() }
    destinations.forEach { (key, dest) ->
        if (key == "duplicates" && data.articles.none { it.duplicateOf != null }) return@forEach
        LinkRow(dest.second, dest.first, r.filter == key && r.query.isBlank(),
            if (key == "unread") NumberFormat.getIntegerInstance().format(count) else null, jumps[key]) { m.select(key) }
    }
    HorizontalDivider(Modifier.padding(vertical = Space.sm))
    LinkRow(Glyph.Highlighter, "ハイライト", shortcut = "N") { m.navigate("notes") }
    LinkRow(Glyph.Sparkles, "AI アシスタント") { m.chat("agent") }
    LinkRow(Glyph.Search, "ライブラリに質問", shortcut = "Q") { m.navigate("research") }
    if (data.proposals.isNotEmpty()) LinkRow(Glyph.GitCompare, "変更の提案", count = data.proposals.size.toString()) { m.navigate("proposals") }
    LinkRow(Glyph.Plus, "URL を追加・購読", shortcut = "L") { m.startSubscribe() }
    LinkRow(Glyph.Rss, "購読の管理") { m.navigate("sources") }
    LinkRow(Glyph.Settings, "設定", count = if (m.conflicts.isNotEmpty()) "要確認" else null) { m.navigate("settings") }
    if (data.settings.searches.isNotEmpty()) {
        Section("保存した検索")
        data.settings.searches.forEach { q -> LinkRow(Glyph.Search, q, q == r.query) { m.select(query = q) } }
    }
    if (data.sources.any { !it.single }) {
        Section("購読先")
        val grouped = remember(data.sources) {
            data.sources.filterNot { it.single }.flatMap { s -> s.folderNames.ifEmpty { listOf("") }.map { it to s } }
                .groupBy({ it.first }, { it.second }).toSortedMap()
        }
        grouped.forEach { (folder, feeds) ->
            if (folder.isNotBlank()) LinkRow(Glyph.Folder, folder, r.filter == "folder:$folder") { m.select("folder:$folder") }
            feeds.forEach { s -> LinkRow(Glyph.Rss, s.title, r.filter == "source:${s.id}") { m.select("source:${s.id}") } }
        }
    }
    val tags = remember(data.articles) { data.articles.flatMap { it.tags }.toSortedSet() }
    if (tags.isNotEmpty()) Section("タグ")
    tags.forEach { t -> LinkRow(Glyph.Tag, t, r.filter == "tag:$t") { m.select("tag:$t") } }
    if (hasHardwareKeyboard) {
        HorizontalDivider(Modifier.padding(vertical = Space.sm))
        LinkRow(Glyph.Keyboard, "コマンド", shortcut = "Ctrl K") { m.showCommands = true }
        LinkRow(Glyph.Keyboard, "キーボード操作", shortcut = "?") { m.showKeys = true }
    }
    DebugControls(m)
}

@Composable
private fun ArticleCompanion(m: ReaderModel, article: Article) {
    if (m.reading.page == "ask") ArticleChat(m, article, Modifier.fillMaxSize(), docked = true)
    else KnowledgePanel(m)
}

@Composable
internal fun Library(m: ReaderModel, start: Dp, end: Dp, verticalFold: Boolean, tabletop: Boolean, sideWidth: Dp?) {
    val r = m.reading
    val list = remember(m.data.articles, m.data.sources, r.query, r.filter, m.retainedUnread) { m.data.filtered(r, m.retainedUnread) }
    val a = m.article?.takeIf { selected ->
        r.detail || r.filter != "podcasts" || list.any { it.id == selected.id }
    }
    val scale = LocalDensity.current.fontScale.coerceIn(1f, 1.55f)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val canSplit = if (verticalFold) start >= 268.dp * scale && maxWidth - end >= 300.dp * scale else maxWidth >= 680.dp * scale
        when {
            canSplit && !tabletop && r.detail && a?.episode != null && (r.page != "ask" || sideWidth != null) -> {
                val divider = if (verticalFold) start else (maxWidth * .44f).coerceIn(300.dp, 480.dp)
                val returnToList = {
                    if (r.articleReturn != "library") m.back()
                    else m.update(r.copy(detail = false, page = "library", episodePane = EpisodePane.Player))
                }
                androidx.activity.compose.BackHandler(r.page == "library", returnToList)
                Row(Modifier.fillMaxSize().background(colors.surface)) {
                    Box(Modifier.width(divider)) {
                        EpisodePlayerScreen(m, a, a.episode, docked = true) {
                            Action(Glyph.PanelLeftOpen, "一覧に戻る") { returnToList() }
                        }
                    }
                    if (verticalFold) Spacer(Modifier.width(end - start)) else VerticalDivider()
                    Box(Modifier.weight(1f)) {
                        if (sideWidth != null) ArticleCompanion(m, a)
                        else ReadingPane(m, a, list, back = false, docked = true)
                    }
                }
            }
            sideWidth != null && a != null -> {
                // Replace the list temporarily without changing the saved list preference.
                Row(Modifier.fillMaxSize().background(colors.surface)) {
                    Box(Modifier.weight(1f)) { ReadingPane(m, a, list, back = false) }
                    if (verticalFold) Spacer(Modifier.width(end - start)) else VerticalDivider()
                    Box(Modifier.width(sideWidth).fillMaxHeight()) { ArticleCompanion(m, a) }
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
                val outsideList = r.articleReturn in setOf("chat", "issues") && list.none { it.id == a?.id }
                val hidden = (r.listHidden || outsideList) && r.detail && a != null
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
                        else if (r.filter == "podcasts") {
                            Box(Modifier.padding(Space.xl)) {
                                Note(when {
                                    list.isNotEmpty() -> "左の一覧からエピソードを選択"
                                    r.query.isNotBlank() -> "ほかのキーワードを試してください"
                                    else -> "番組を購読すると、新しいエピソードがここに届きます。"
                                })
                            }
                        } else if (list.isNotEmpty()) Note("左の一覧から記事を選択")
                        else OutlinedButton({ m.startSubscribe(feed = true) }) { Text("サイトを購読") }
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
            if (showMenu) Action(Glyph.Menu, "ライブラリ") { m.navigate("menu") }
            Text(if (r.filter == "all") "すべて" else title(r.filter, m.data), Modifier.weight(1f).padding(start = if (showMenu) 0.dp else 12.dp),
                maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            if (r.filter == "podcasts") Action(Glyph.Plus, "番組を購読") { m.startSubscribe(feed = true) }
            if (r.filter == "later") Action(Glyph.Plus, "URL を追加", shortcut = "L") { m.startSubscribe() }
            Action(Glyph.Search, "検索", shortcut = "/") { search = !search; if (!search) m.select(r.filter) }
            if (r.filter != "later" && r.filter!="podcasts") Action(Glyph.Plus, "購読を追加") { m.startSubscribe(feed = true) }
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
                placeholder = { Text(if (r.filter == "podcasts") "エピソードを検索" else "本文・見出しを検索") }, singleLine = true, trailingIcon = {
                    Action(if (saved) Glyph.Saved else Glyph.Bookmark,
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
                val podcasts = r.filter == "podcasts"
                Icon(if (podcasts) Glyph.Headphones else Glyph.FileText, null, Modifier.size(40.dp), tint = colors.onSurfaceVariant)
                Section(when {
                    podcasts && r.query.isNotBlank() -> "該当するエピソードはありません"
                    podcasts -> "エピソードはまだありません"
                    r.query.isNotBlank() -> "該当する記事はありません"
                    else -> "記事はありません"
                })
                when {
                    podcasts && r.query.isNotBlank() -> OutlinedButton({ m.select(r.filter) }) { Text("検索をクリア") }
                    podcasts -> OutlinedButton({ m.startSubscribe(feed = true) }) { Text("番組を探す") }
                    r.filter == "all" && r.query.isBlank() -> OutlinedButton({ m.startSubscribe(feed = true) }) { Text("購読を追加") }
                    else -> OutlinedButton({ m.select() }) { Text("すべての記事へ") }
                }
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
                    SwipeHeadline(m, a) { modifier ->
                        Headline(m, a, sources[a.sourceId], a.id == r.articleId, r.images, modifier) { m.open(a) }
                    }
                }
            }
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(horizontal = Space.md), verticalAlignment = Alignment.CenterVertically) {
                Text("${NumberFormat.getIntegerInstance().format(if (r.filter == "unread") list.count { !it.read } else list.size)} 件", Modifier.weight(1f), fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                Action(Glyph.CheckCheck, "表示中を既読にする") {
                    markAll = list.filterNot { it.read }
                }
                Action(Glyph.Sparkles, "表示中の記事に質問") { m.chat("results") }
                Action(Glyph.Clock, "今日") { m.openToday() }
            }
        }
    }
}

@Composable
private fun ListToggle(hidden: Boolean, toggle: () -> Unit) {
    val label = if (hidden) "記事一覧を表示" else "記事一覧を畳む"
    Action(if (hidden) Glyph.PanelLeftOpen else Glyph.PanelLeftClose, label, onClick = toggle)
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
            conflicts > 0 -> Glyph.CloudExclamationPoint
            m.offline -> Glyph.CloudOff
            else -> Glyph.RefreshCw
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
internal fun Photo(m: ReaderModel, path: String, modifier: Modifier) {
    var failed by remember(path) { mutableStateOf(false) }
    if (failed) Spacer(modifier) else {
        val request = remember(path, m.deviceId) { m.image(path) }
        AsyncImage(request, null, imageLoader = m.images, modifier = modifier,
            contentScale = ContentScale.Crop, onError = { failed = true })
    }
}

@Composable
private fun ArticleMeta(m: ReaderModel, a: Article, source: Source?, images: Boolean) {
    Row(Modifier.height(maxOf(20.dp, 21.dp * LocalDensity.current.fontScale)), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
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
        else Icon(Glyph.Rss, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
        Text(a.source, Modifier.weight(1f), color = colors.onSurfaceVariant, fontSize = ReaderType.meta,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (a.level == "star") Icon(Glyph.Starred, "スター", Modifier.size(16.dp), tint = colors.tertiary)
        if (a.level == "highlight") Icon(Glyph.Highlighter, "強調", Modifier.size(16.dp), tint = colors.tertiary)
        if (a.saved) Icon(Glyph.Saved, "保存済み", Modifier.size(16.dp), tint = colors.primary)
        a.reading?.score?.takeIf { a.saved }?.let {
            Text("${it}点", fontSize = 12.sp, color = colors.primary, maxLines = 1)
        }
        Text(stamp(a.published, true), fontSize = 12.sp, color = colors.onSurfaceVariant, maxLines = 1)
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
private fun Headline(m: ReaderModel, a: Article, source: Source?, selected: Boolean, images: Boolean, modifier: Modifier, open: () -> Unit) {
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(Radius.row)).background(if (selected) colors.surface else Color.Transparent).clickable(onClick = open)) {
        Column(Modifier.padding(Space.lg), verticalArrangement = Arrangement.spacedBy(Space.tight)) {
            ArticleMeta(m, a, source, images)
            // Reserve the same three lines for every item, at the user's text size.
            val height = 74.dp * LocalDensity.current.fontScale + Space.tight
            Row(Modifier.height(maxOf(height, 68.dp)), horizontalArrangement = Arrangement.spacedBy(Space.md),
                verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(Space.tight)) {
                    Text(a.title.ifBlank { "無題" }, style = LocalTextStyle.current.copy(lineBreak = LineBreak.Heading),
                        fontSize = ReaderType.headline, lineHeight = 23.sp, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        fontWeight = if (a.read) FontWeight.Medium else FontWeight.Bold)
                    if (a.episode != null) {
                        val duration = a.episode.duration
                        val largeText = LocalDensity.current.fontScale > 1.2f
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                            Icon(Glyph.Headphones, null, Modifier.size(15.dp), tint = colors.onSurfaceVariant)
                            Text(when {
                                a.played > 0 -> playbackTime(a.played) + " から再開"
                                duration != null -> playbackTime(duration)
                                else -> "ポッドキャスト"
                            }, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis,
                                fontSize = ReaderType.summary, lineHeight = 21.sp, color = colors.onSurfaceVariant)
                            if (!largeText && a.played > 0 && duration != null && duration > 0) LinearProgressIndicator(
                                progress = { (a.played.toFloat() / duration).coerceIn(0f, 1f) }, modifier = Modifier.width(44.dp))
                        }
                    } else {
                        val excerpt = a.memos.maxByOrNull { it.createdAt }?.let { "メモ · ${it.text}" } ?: remember(a.paragraphs, a.rss?.summary, a.reading?.brief?.summary) {
                            a.excerpt() ?: a.paragraphs.firstOrNull()?.take(161)
                        }
                        if (excerpt != null) Text(excerpt, fontSize = ReaderType.summary, lineHeight = 21.sp,
                            maxLines = 2, overflow = TextOverflow.Ellipsis, color = colors.onSurfaceVariant)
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
private fun ReadingPane(m: ReaderModel, a: Article, list: List<Article>, back: Boolean, controls: Boolean = true, listHidden: Boolean? = null, docked: Boolean = false) {
    val original = remember(a.url) { originalUrl(a.url) }
    val title = a.title.ifBlank { "無題" }
    val web = m.showingOriginal && original != null
    // Keep the LazyColumn mounted to preserve the exact scroll offset even
    // inside a photo or an expanded transcript with no paragraph coordinate.
    Box(Modifier.fillMaxSize()) {
        val hidden = if (web) Modifier.clearAndSetSemantics {} else Modifier
        Column(hidden.fillMaxSize().background(colors.surface)) {
            ReaderContent(m, a, list, title, back, controls, listHidden, original != null, docked)
        }
        if (web) Surface(Modifier.fillMaxSize(), color = colors.surface) {
            OriginalPage(title, original, m) { m.showingOriginal = false }
        }
    }
    if (m.adjusting) Adjust(m, a) { m.adjusting = false }
}

@Composable
private fun ColumnScope.ReaderContent(m: ReaderModel, a: Article, list: List<Article>, title: String, back: Boolean,
                                      controls: Boolean, listHidden: Boolean?, hasOriginal: Boolean, docked: Boolean) {
    val latest = m.data.articles.find { it.id == a.id }
    val progress = m.translation.progressLabel(a.paragraphs.size)
    if (a.content == "partial" && (a.episode == null || a.episode.transcriptUrl != null) && latest?.revision == a.revision && !m.offline) {
        LaunchedEffect(a.id, a.revision) {
            delay(300)
            m.expandExcerpt(a)
        }
    }
    if (latest != null && latest.revision != a.revision) {
        LaunchedEffect(latest.revision) {
            if (latest.content == "full" && (a.content in setOf("partial","queued","fetching") || (a.episode?.starts == null && latest.episode?.starts != null)) && latest.revision == a.revision + 1) m.open(latest,exact = true)
        }
        Row(Modifier.fillMaxWidth().background(colors.surfaceContainer).padding(start = Space.lg, end = Space.xs),
            verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Note("記事が更新されました") }
            OutlinedButton({ m.open(latest, exact = true) }) { Text("最新版を開く") }
        }
    }
    val pane = m.reading.episodePane
    if (!docked && a.episode != null && (pane == EpisodePane.Player || pane == EpisodePane.Chapters)) {
        EpisodePlayerScreen(m, a, a.episode) {
            if (listHidden != null) ListToggle(listHidden) {
                m.update(m.reading.copy(detail = true, listHidden = !listHidden))
            } else if (back) Action(Glyph.ChevronDown, "一覧に戻る") { m.back() }
        }
        return
    }
    if (a.episode != null) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Space.xs),
            verticalAlignment = Alignment.CenterVertically) {
            if (!docked) Action(Glyph.ArrowLeft, "プレーヤーに戻る") { m.episodePane(EpisodePane.Player) }
            if (progress != null) {
                Text(progress, Modifier.weight(1f), fontSize = ReaderType.meta)
                TranslationControls(m)
            } else if (docked) {
                val index = pane == EpisodePane.Chapters
                EpisodeTab(if (a.episode.starts == null) "詳細" else "書き起こし", !index) { m.episodePane(EpisodePane.Notes) }
                EpisodeTab("目次", index) { m.episodePane(EpisodePane.Chapters) }
                Spacer(Modifier.weight(1f))
                ReadingModes(m, compact = true)
            } else {
                Text(if (a.episode.starts != null) "書き起こし" else "詳細", Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                ReadingModes(m, compact = true)
            }
            Action(Glyph.Sparkles, "番組に質問") { m.askHere() }
            ArticleMenu(m, a, latest?.revision == a.revision)
        }
        if (docked && pane == EpisodePane.Chapters) {
            HorizontalDivider()
            EpisodeContents(m, a, a.episode, a.episode.chapters.ifEmpty { (a.rss ?: a.reading?.brief)?.chapters.orEmpty() }) {}
            return
        }
    } else BoxWithConstraints(Modifier.fillMaxWidth()) {
        val compact = maxWidth < 440.dp
        val showBack = back || (m.reading.detail && m.reading.articleReturn in setOf("issues", "chat"))
        Header(title, if (showBack) m::back else null, subtitle = progress, leading = if (listHidden == null || showBack) null else ({
            ListToggle(listHidden) {
                m.update(m.reading.copy(detail = true, listHidden = !listHidden))
            }
        })) {
            if (progress != null) TranslationControls(m)
            else {
                Action(if (a.read) Glyph.CircleCheck else Glyph.Circle,
                    if (a.read) "未読に戻す" else "既読にする", shortcut = "M") { m.change(a, "read", JsonPrimitive(!a.read)) }
                val star = a.level == "star"
                if (!compact) Action(if (star) Glyph.Starred else Glyph.Star, if (star) "スターを外す" else "スターを付ける",
                    if (star) colors.tertiary else colors.onSurfaceVariant, shortcut = "F") {
                    m.change(a, "manual", JsonPrimitive(if (star) "off" else "star"))
                }
            }
            ShareAction(m, a)
            Action(Glyph.Globe, "元のページを表示", enabled = hasOriginal, shortcut = "O") { m.showingOriginal = true }
            ArticleMenu(m, a, latest?.revision == a.revision, compact || progress != null)
        }
    }
    TranslationRule(m.translation, a.paragraphs.size)
    BoxWithConstraints(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.TopCenter) {
        val scale = LocalDensity.current.fontScale
        val parallel = m.translation.mode == '2' && maxWidth >= 640.dp * scale.coerceAtLeast(1f)
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (parallel) TranslationLabels()
            key(a.id, a.revision, this@BoxWithConstraints.maxWidth, scale, parallel, pane == EpisodePane.Summary) { Body(m, a, parallel, docked) }
            if (a.episode?.starts != null) ReturnToCue(m, a, Modifier.padding(vertical = Space.xs))
        }
    }
    if (controls && (a.episode == null || m.reading.selection != null)) ArticleBar(m, a, list)
}

@Composable
private fun ColumnScope.Body(m: ReaderModel, a: Article, parallel: Boolean, docked: Boolean) {
    val r = m.reading
    val anchor = remember { if (r.episodePane == EpisodePane.Summary) -1 else r.paragraph.coerceIn(-1, a.paragraphs.lastIndex) }
    val offset = remember { r.offset }
    val rows = remember(a.inserts, r.images) { ArticleRows(a, r.images) }
    val scroll = remember(rows) { LazyListState(rows.rowFor(anchor)) }
    val cue by remember(a.id, a.revision) {
        derivedStateOf { if (m.player.id == a.id) a.episode?.at(m.player.elapsed) ?: -1 else -1 }
    }
    if (a.episode?.starts != null) {
        FollowTranscript(m, a, rows, scroll) { cue }
    }
    val layouts = remember { mutableStateMapOf<Int, TextLayoutResult>() }
    val headers = remember { mutableMapOf<Int, Int>() }
    LaunchedEffect(scroll) {
        m.citationJumps.collect { paragraph ->
            scroll.scrollToItem(rows.rowFor(paragraph))
            m.progress(a, paragraph, 0)
        }
    }
    LaunchedEffect(scroll) {
        if (anchor >= 0 && offset > 0 && !m.following(a)) {
            val layout = snapshotFlow { layouts[anchor] to m.following(a) }.first { it.first != null || it.second }.first
            if (layout != null && !m.following(a)) {
                val line = layout.getLineForOffset(offset.coerceAtMost(layout.layoutInput.text.length))
                scroll.scrollToItem(rows.rowFor(anchor), headers.getOrDefault(anchor, 0) + layout.getLineTop(line).toInt())
            }
        }
        // Reflow can move the first character within a line. Only actual reading
        // gestures should publish a new position, never the restore itself.
        snapshotFlow {
            if (!scroll.isScrollInProgress || m.following(a)) return@snapshotFlow null
            val p = rows.paragraphAt(scroll.firstVisibleItemIndex) ?: return@snapshotFlow null
            val layout = layouts[p]
            val char = layout?.getLineStart(layout.getLineForVerticalPosition((scroll.firstVisibleItemScrollOffset - headers.getOrDefault(p, 0)).coerceAtLeast(0).toFloat())) ?: 0
            p.coerceAtMost(a.paragraphs.lastIndex) to char
        }.filterNotNull().distinctUntilChanged().collect { (p, char) -> m.progress(a, p, if (m.translation.mode == '3' && a.codeLanguage(p) == null) 0 else char) }
    }
    LazyColumn(Modifier.widthIn(max = if (parallel) 1080.dp else 728.dp).weight(1f).fillMaxWidth(), state = scroll, contentPadding = PaddingValues(bottom = 48.dp)) {
        item {
            Column(Modifier.padding(horizontal = Space.xl, vertical = Space.xl), verticalArrangement = Arrangement.spacedBy(Space.lg)) {
                if (!docked) Text(a.title.ifBlank { "無題" }, style = LocalTextStyle.current.copy(lineBreak = LineBreak.Heading), fontSize = 26.sp, lineHeight = 37.sp, fontWeight = FontWeight.Bold)
                if (!docked) Note("${a.source}  ·  ${stamp(a.published)}")
                if (a.level != "off") Text(if (a.level == "star") "★  スター" else "強調", color = colors.primary)
                a.reading?.score?.let { Note("自動で追加 ・ ${it}点") }
                a.episode?.let { EpisodeNotes(m, a, it, docked) }
                a.video?.let { v ->
                    Note(when {
                        v.starts.isEmpty() -> "字幕がないため、動画の説明を表示しています"
                        v.automatic -> "書き起こし · 自動字幕"
                        else -> "書き起こし · 公開字幕"
                    })
                }
                (a.rss ?: a.reading?.brief?.takeIf { a.saved || a.reading.revision == a.revision })?.let { brief ->
                    var expanded by rememberSaveable(a.id, a.revision) { mutableStateOf(r.episodePane == EpisodePane.Summary) }
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(colors.surfaceContainer)) {
                        Row(Modifier.fillMaxWidth().clickable(enabled = brief.summary != null) { expanded = !expanded }
                            .heightIn(min = ReaderSize.androidTouch).padding(horizontal = Space.md),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                            Icon(Glyph.FileText, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                            val busy = brief.status == "queued" || brief.status == "running"
                            Text(when {
                                brief.summary != null -> "要約"
                                busy -> "要約を作成中"
                                else -> "要約を作成できませんでした"
                            }, Modifier.weight(1f), fontSize = ReaderType.label, fontWeight = FontWeight.Medium)
                            if (busy && brief.summary == null) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                            if (brief.status == "failed" && a.revision == m.data.articles.find { it.id == a.id }?.revision)
                                OutlinedButton({ m.refreshArticle(a, "summary") }, enabled = m.busy == 0) { Text("要約を再試行") }
                            if (brief.summary != null) Icon(if (expanded) Glyph.ChevronUp else Glyph.ChevronDown, null,
                                Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                        }
                        if (expanded && brief.summary != null) {
                            Text(brief.summary, Modifier.padding(start = Space.md, end = Space.md, bottom = Space.md),
                                fontSize = 16.sp, lineHeight = 27.sp)
                            if (brief.guests.isNotEmpty()) Text("ゲスト　"+brief.guests.joinToString("、"), Modifier.padding(Space.md))
                            if (brief.books.isNotEmpty()) Text("紹介された本　"+brief.books.joinToString("、"), Modifier.padding(Space.md))
                            brief.questions.forEach { q ->
                                HorizontalDivider()
                                Row(Modifier.fillMaxWidth().clickable(enabled = m.sending == null, role = Role.Button, onClickLabel = "AI に送信") {
                                    m.askFromBrief(a, q)
                                }.heightIn(min = ReaderSize.androidTouch).padding(Space.md),
                                    horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                                    Icon(Glyph.Sparkles, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                                    Note(q)
                                }
                            }
                        }
                    }
                }
                if (a.tags.isNotEmpty()) Note(a.tags.joinToString("  ") { "#$it" })
                if (a.episode == null && r.images && a.image != null && !rows.hasPhotos) {
                    ReaderPhoto(m, "article/${a.id}", null, Modifier.fillMaxWidth().aspectRatio(1.65f), ContentScale.Crop)
                }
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
            val seconds = a.episode?.starts?.getOrNull(index)
            val active = seconds != null && cue == index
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
                val links = if (translated == null && a.episode?.starts == null)
                    a.episode?.noteLinks?.get(index.toString()).orEmpty().filter { it.fits(text) } else emptyList()
                val linkColor = colors.primary
                val marked = remember(a.highlights, a.revision, index, translated, text, spans, palette, links, linkColor, active) {
                    buildAnnotatedString {
                        append(text)
                        if (seconds != null) styleSpeaker(text, active, linkColor)
                        if (spans != null) applySyntax(spans, palette)
                        for (link in links) addStyle(SpanStyle(color = linkColor,
                            textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline), link.start, link.end)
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
                        if (!s.collapsed) {
                            if (seconds != null) m.browsingTranscript = true
                            m.update(m.reading.copy(selection = Passage(index, s.start, s.end, translated)))
                        }
                    }, modifier = Modifier.fillMaxWidth().episodeTaps(m, a, text, links) { layouts[index] }.appendTextContextMenuComponents {
                        fun hasSelection(): Boolean {
                            val current = m.reading
                            return current.articleId == a.id && current.revision == a.revision &&
                                current.selection?.paragraph == index && current.selection?.translation == translated
                        }
                        if (!hasSelection()) return@appendTextContextMenuComponents
                        item("highlight", "ハイライト") {
                            if (hasSelection()) m.highlight(quick = true)
                            close()
                        }
                        item("ask", "AIに質問") {
                            if (hasSelection()) m.askHere()
                            close()
                        }
                    }.then(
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
            if (seconds != null) {
                Cue(m, a, index, seconds, active, Modifier.onSizeChanged { headers[index] = it.height })
            }
            a.video?.starts?.getOrNull(index)?.let { seconds ->
                val context = LocalContext.current
                val url = originalUrl(a.url)?.newBuilder()?.setQueryParameter("t", "${seconds}s")?.build()
                Row(Modifier.onSizeChanged { headers[index] = it.height }.padding(horizontal = Space.xl)
                    .heightIn(min = 44.dp).clickable(enabled = url != null) { url?.let { externalPage(context, it, m) } },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
                    Icon(Glyph.CirclePlay, "ここから再生", Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                    Text(playbackTime(seconds), fontFamily = FontFamily.Monospace, fontSize = ReaderType.meta, color = colors.onSurfaceVariant)
                }
            }
            val post = a.quotedPost?.takeIf { it.paragraph == index }
            if (post != null) {
                QuotedPostCard(post, m, { headers[index] = it }) {
                    TranslationPair(index, m.translation, parallel, 0.dp, content, Space.md)
                }
            } else if (language != null) {
                ArticleCode(language, paragraph, { headers[index] = it }) { content(null, true) }
            } else TranslationPair(index, m.translation, parallel, gap, content)
            DisposableEffect(index) { onDispose { layouts.remove(index); headers.remove(index) } }
        }
        if (a.content in setOf("excerpt", "queued", "fetching") || (a.content == "partial" && a.episode == null)) item {
            Box(Modifier.padding(horizontal = Space.xl, vertical = Space.md)) {
                Note(if (a.content == "queued" || a.content == "fetching") "本文を取得中…" else "抜粋のみ")
            }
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
private fun QuotedPostCard(post: QuotedPost, m: ReaderModel, measured: (Int) -> Unit, body: @Composable () -> Unit) {
    val context = LocalContext.current
    val url = remember(post.id) { post.url() }
    val shape = MaterialTheme.shapes.medium
    Column(Modifier.padding(horizontal = Space.xl).padding(bottom = Space.lg).clip(shape)
        .background(colors.surfaceContainerLow).border(1.dp, colors.outlineVariant, shape)) {
        Row(Modifier.fillMaxWidth().onSizeChanged { measured(it.height) }
            .clickable(enabled = url != null) { url?.let { externalPage(context, it, m) } }
            .heightIn(min = ReaderSize.androidTouch).padding(Space.md),
            horizontalArrangement = Arrangement.spacedBy(Space.sm), verticalAlignment = Alignment.CenterVertically) {
            Text("引用元", color = colors.onSurfaceVariant, fontSize = ReaderType.meta)
            Text(buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(post.name) }
                if (post.handle.isNotEmpty()) withStyle(SpanStyle(color = colors.onSurfaceVariant)) { append("  @" + post.handle) }
            }, Modifier.weight(1f), fontSize = ReaderType.summary)
            if (url != null) Icon(Glyph.ExternalLink, "引用元を開く", Modifier.size(18.dp), tint = colors.onSurfaceVariant)
        }
        body()
    }
}

@Composable
private fun ArticleBar(m: ReaderModel, a: Article, list: List<Article>) {
    val index = list.indexOfFirst { it.id == a.id }
    val r = m.reading
    HorizontalDivider()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val em = with(LocalDensity.current) { barCaptionSize.toDp() }
        val twoRows = maxWidth < maxOf(ReaderSize.androidTouch, em * 2 + Space.lg) * 6
        val navigation: @Composable RowScope.() -> Unit = {
            ReadingAction(Glyph.ChevronUp, "前へ", "前の記事", "K", enabled = index > 0) { m.open(list[index - 1]) }
            ReadingAction(Glyph.ChevronDown, "次へ", "次の記事", "J", enabled = index >= 0 && index < list.lastIndex) { m.open(list[index + 1]) }
            ReadingAction(if (a.saved) Glyph.Saved else Glyph.Bookmark, if (a.saved) "保存済" else "保存",
                if (a.saved) "保存を解除" else "あとで読む", "S", active = a.saved) { m.change(a, "saved", JsonPrimitive(!a.saved)) }
        }
        val tools: @Composable RowScope.() -> Unit = {
            ReadingAction(Glyph.NotebookPen, "メモ", "記事のメモ", "B", active = r.page == "memos" || r.page == "annotation") {
                if (r.page == "memos") m.back() else m.navigate("memos")
            }
            ReadingModes(m)
            val asking = r.page == "ask"
            ReadingAction(Glyph.Sparkles, "AI", if (asking) "対話を閉じる" else "AI に質問", "A", active = asking) {
                if (asking) m.back() else m.askHere()
            }
        }
        Column(Modifier.fillMaxWidth().padding(vertical = Space.xs), verticalArrangement = Arrangement.spacedBy(Space.sm)) {
            if (twoRows) Row(verticalAlignment = Alignment.CenterVertically, content = navigation)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (!twoRows) navigation()
                tools()
            }
        }
    }
}

@Composable
private fun ArticleMenu(m: ReaderModel, a: Article, latest: Boolean, showStar: Boolean = true) {
    var expanded by remember(a.id) { mutableStateOf(false) }
    var editing by rememberSaveable(a.id) { mutableStateOf(false) }
    val label = "メモを付けてあとで読む"
    if (editing) {
        var note by rememberSaveable(a.id) { mutableStateOf("") }
        AlertDialog(onDismissRequest = { editing = false }, title = { Text(label) }, text = {
            OutlinedTextField(note, { note = it }, minLines = 3, maxLines = 5, isError = note.length > 1000,
                placeholder = { Text("どこで、何が気になった？") },
                supportingText = { Text("${note.length} / 1,000") })
        }, confirmButton = {
            OutlinedButton({ m.memo(a, note, "saved"); editing = false }, enabled = note.isNotBlank() && note.length <= 1000) { Text("保存") }
        }, dismissButton = { TextButton({ editing = false }) { Text("キャンセル") } })
    }
    val ready = latest && m.busy == 0 && a.content !in setOf("queued", "fetching")
    val preparing = (a.rss ?: a.reading?.brief)?.status in setOf("queued", "running")
    Box {
        Action(Glyph.EllipsisVertical, "記事の操作") { expanded = true }
        DropdownMenu(expanded, { expanded = false }) {
            FeedAction(m, a) { expanded = false }
            if (showStar) {
                val star = a.level == "star"
                DropdownMenuItem(text = { Text(if (star) "スターを外す" else "スターを付ける") }, leadingIcon = { Icon(Glyph.Star, null) },
                    onClick = { expanded = false; m.change(a, "manual", JsonPrimitive(if (star) "off" else "star")) })
            }
            if (a.episode != null) {
                DropdownMenuItem(text = { Text(if (a.saved) "保存を解除" else "あとで読む") }, leadingIcon = { Icon(Glyph.Bookmark, null) },
                    onClick = { expanded = false; m.change(a, "saved", JsonPrimitive(!a.saved)) })
                DropdownMenuItem(text = { Text(if (a.read) "未読に戻す" else "既読にする") }, leadingIcon = { Icon(Glyph.CircleCheck, null) },
                    onClick = { expanded = false; m.change(a, "read", JsonPrimitive(!a.read)) })
                DropdownMenuItem(text = { Text("ハイライトを追加") }, leadingIcon = { Icon(Glyph.Highlighter, null) },
                    onClick = { expanded = false; m.highlight() })
                if (originalUrl(a.url) != null) DropdownMenuItem(text = { Text("元のページを表示") }, leadingIcon = { Icon(Glyph.Globe, null) },
                    onClick = { expanded = false; m.showingOriginal = true })
            }
            DropdownMenuItem(text = { Text("記事のメモ") }, trailingIcon = { KeyHint("B") }, leadingIcon = { Icon(Glyph.NotebookPen, null) },
                onClick = { expanded = false; m.navigate("memos") })
            if (!a.saved) DropdownMenuItem(text = { Text(label) }, leadingIcon = { Icon(Glyph.Bookmark, null) },
                onClick = { expanded = false; editing = true })
            DropdownMenuItem(text = { Text("評価とタグ") }, trailingIcon = { KeyHint("R") },
                leadingIcon = { Icon(Glyph.SlidersHorizontal, null) },
                onClick = { expanded = false; m.adjusting = true })
            if (latest) {
                HorizontalDivider()
                if (a.episode == null) DropdownMenuItem(text = { Text("記事を再読み込み") },
                    leadingIcon = { Icon(Glyph.RefreshCw, null) },
                    enabled = ready && a.url.isNotBlank(),
                    onClick = { expanded = false; m.refreshArticle(a, "extract") })
                DropdownMenuItem(text = { Text(if ((a.rss ?: a.reading?.brief)?.summary == null) "要約を作成" else "要約を再生成") },
                    leadingIcon = { Icon(Glyph.FileText, null) },
                    enabled = ready && !preparing && a.paragraphs.isNotEmpty(),
                    onClick = { expanded = false; m.refreshArticle(a, "summary") })
                if (a.saved || a.rss?.translation != null) DropdownMenuItem(text = { Text("要約と翻訳を再生成") },
                    leadingIcon = { Icon(Glyph.Sparkles, null) },
                    enabled = ready && !preparing && a.paragraphs.isNotEmpty(),
                    onClick = { expanded = false; m.refreshArticle(a, "generate") })
            }
        }
    }
}

@Composable
private fun Adjust(m: ReaderModel, a: Article, dismiss: () -> Unit) {
    var tags by rememberSaveable { mutableStateOf(a.tags.joinToString(", ")) }
    var confirmClear by rememberSaveable(a.id) { mutableStateOf(false) }
    if (confirmClear) {
        Confirm("評価履歴を消しますか？", "この記事の評価履歴を消します。", "消す", { confirmClear = false }) {
            m.post("/history/clear", json("articleId" to a.id))
            confirmClear = false
            dismiss()
        }
    }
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
            DestructiveAction("この記事の評価履歴を消す") { confirmClear = true }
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
