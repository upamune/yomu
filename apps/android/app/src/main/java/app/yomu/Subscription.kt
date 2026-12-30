package app.yomu

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonArray

@Composable
private fun AddTabs(feed: Boolean, enabled: Boolean, select: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().selectableGroup()) {
        listOf(false, true).forEach { rss ->
            val active = feed == rss
            val tint = if (active) colors.primary else colors.onSurfaceVariant
            Column(Modifier.weight(1f).selectable(active, enabled, Role.Tab) { select(rss) }) {
                Row(Modifier.fillMaxWidth().heightIn(min = ReaderSize.androidTouch),
                    horizontalArrangement = Arrangement.spacedBy(Space.sm, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (rss) Glyph.Rss else Glyph.Bookmark, null,
                        modifier = Modifier.size(18.dp), tint = tint)
                    Text(if (rss) "購読" else "あとで読む", color = tint, fontWeight = FontWeight.SemiBold)
                }
                Box(Modifier.fillMaxWidth().height(2.dp), contentAlignment = Alignment.BottomCenter) {
                    HorizontalDivider(thickness = if (active) 2.dp else 1.dp,
                        color = if (active) tint else colors.outlineVariant)
                }
            }
        }
    }
}

@Composable
private fun UrlField(label: String, text: String, enabled: Boolean, change: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Space.sm)) {
        Text(label, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
        OutlinedTextField(text, change, Modifier.fillMaxWidth(), enabled = enabled, singleLine = true,
            shape = RoundedCornerShape(Radius.row), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            placeholder = { Text("https://") }, leadingIcon = { Icon(Glyph.Link, null) },
            trailingIcon = if (text.isEmpty()) null else {
                { Action(Glyph.X, "URL を消去", enabled = enabled) { change("") } }
            })
    }
}

@Composable
private fun AddButton(title: String, enabled: Boolean, click: () -> Unit) {
    Button(click, enabled = enabled, shape = RoundedCornerShape(Radius.row),
        modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) { Text(title, fontWeight = FontWeight.SemiBold) }
}

@Composable
internal fun Subscribe(m: ReaderModel) {
    val r = m.reading
    val d = m.discovery
    var examples by remember(d) { mutableStateOf<List<String>>(emptyList()) }
    var preview by remember(d, examples) { mutableStateOf<List<Link>?>(null) }
    val feed = r.repairId != null || r.addFeed
    val idle = m.busy == 0
    var catalog by rememberSaveable { mutableStateOf(r.filter == "podcasts" && r.repairId == null && r.share.isBlank()) }
    var query by rememberSaveable { mutableStateOf("") }
    var advanced by rememberSaveable { mutableStateOf(r.render) }
    val joining = r.fromArticleId != null
    Screen(if (joining) "購読先を選ぶ" else if (r.repairId == null) "URL を追加" else "抽出規則を修正", m) {
        if (joining) {
            Note("「${m.article?.title.orEmpty()}」を選んだ購読先にまとめます。")
        } else if (r.repairId == null) {
            AddTabs(feed, idle) { m.update(r.copy(addFeed = it)) }
        }
        val hasFeeds = !d?.feeds.isNullOrEmpty()
        if (feed && r.repairId == null && (!joining || !hasFeeds || catalog)) {
            TextButton({
                catalog = !catalog
                m.editUrl(r.share,false)
            }, enabled=idle) {
                Icon(if (catalog) Glyph.Link else Glyph.Headphones,null)
                Spacer(Modifier.width(8.dp))
                Text(if (catalog) "RSS の URL で購読" else "ポッドキャストを探す")
            }
        }
        if (feed && catalog) {
            OutlinedTextField(query,{query=it; m.editUrl(r.share,false)},Modifier.fillMaxWidth(),
                enabled=idle,singleLine=true,label={Text("番組名")})
        } else UrlField(if (feed) "サイトまたはフィードの URL" else "記事の URL", r.share, idle) { m.editUrl(it, r.render) }
        if (!feed) {
            OutlinedTextField(r.saveDraft, { m.update(r.copy(saveDraft = it)) },
                modifier = Modifier.fillMaxWidth(), enabled = idle, minLines = 2, maxLines = 4,
                label = { Text("保存メモ（任意）") }, placeholder = { Text("どこで、何が気になった？") },
                isError = r.saveDraft.length > 1000)
            if (r.saveDraft.length > 1000) Note("保存メモは 1,000 文字以内で入力してください。")
            m.data.settings.later.provider.takeIf { it.isNotBlank() }?.let { Note("要点を作成するため、本文の抜粋を ${m.data.settings.ai.forUse("laterSummary")?.description ?: providerLabel(it)} に送ります。") }
            AddButton("あとで読むに追加", idle && r.saveDraft.length <= 1000 && r.share.isNotBlank() && r.share.trim().length <= 2048, m::saveUrl)
            if (r.share.trim().length > 2048) Note("記事の URL は 2,048 文字以内で入力してください。")
            return@Screen
        }
        if (!catalog && (!joining || !hasFeeds || advanced)) TextButton({ advanced = !advanced }) {
            Icon(if (advanced) Glyph.ChevronUp else Glyph.ChevronDown, null)
            Text(if (r.render) "詳細設定 · JavaScript オン" else "詳細設定")
        }
        if (!catalog && advanced) Toggle("JavaScript を実行して確認", r.render) { m.editUrl(r.share, it) }
        if (d == null || (d.feeds.isEmpty() && d.links.isEmpty())) {
            if (catalog) AddButton("Apple Podcasts で検索", idle && query.trim().length in 1..100) { m.findPodcast(query) }
            else AddButton("フィードを探す", idle && r.share.isNotBlank(), m::discover)
        } else if (r.repairId == null) {
            Field("フォルダ（任意）", r.folder, { m.update(r.copy(folder = it)) })
        }
        if (r.repairId != null) {
            Section("以前の記事")
            m.data.articles.filter { it.sourceId == r.repairId }.take(3).forEach { Note(it.title) }
        }
        if (d != null) {
            if (d.feeds.isEmpty() && d.links.isEmpty()) Note("記事が見つかりません。URL または描画方法を見直してください。")
            if (d.feeds.isNotEmpty()) Section(if (catalog) "番組" else "フィード")
            d.feeds.forEach { item ->
                Text(item.title)
                if (!catalog) Note(item.url)
                item.headlines.forEach { Note("・$it") }
                if (d.feeds.size == 1) {
                    AddButton(if (joining) "まとめて購読" else "購読する", idle && r.folder.length <= 200) { m.subscribe(item.url) }
                } else {
                    OutlinedButton({ m.subscribe(item.url) }, enabled = idle && r.folder.length <= 200) { Text("このフィードを購読") }
                }
            }
            if (d.links.isNotEmpty() && (!joining || d.feeds.isEmpty())) {
                Section("一覧から記事を 2 件選ぶ")
                Note("同じ並びの見出しを選びます。次回から共通の規則で取得します。")
                d.links.distinctBy { it.url }.forEach { item ->
                    val active = item.url in examples
                    val enabled = active || examples.size < 2
                    val toggle = { examples = if (active) examples - item.url else examples + item.url }
                    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = toggle), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(active, { toggle() }, enabled = enabled)
                        Column { Text(item.title); Note(item.url) }
                    }
                }
                OutlinedButton({ m.preview(examples) { preview = it } }, enabled = examples.size == 2 && m.busy == 0) {
                    Text("取り込む見出しを確認")
                }
                preview?.let { rows ->
                    Note("抽出結果 ${rows.size}件")
                    rows.take(8).forEach { Note("・${it.title}") }
                }
                Button({ m.subscribe(r.share.trim(), examples) }, enabled = m.busy == 0 && examples.size == 2 && !preview.isNullOrEmpty()) {
                    Text("選択した例で登録（${examples.size}/2）")
                }
            }
        }
    }
}

@Composable
internal fun Sources(m: ReaderModel) {
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { it?.let(m::importOpml) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/xml")) { it?.let { m.export(it, false) } }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var stop by remember { mutableStateOf<Source?>(null) }
    Screen("購読の管理", m, { Action(Glyph.Plus, "購読を追加") { m.startSubscribe(feed = true) } }) {
        FlowRow {
            TextButton({ open.launch(arrayOf("*/*")) }) { Text("OPML を取り込む") }
            TextButton({ save.launch("yomu.opml") }) { Text("OPML を保存") }
        }
        m.data.sources.filterNot { it.single }.sortedBy { it.title }.forEach { s ->
            HorizontalDivider()
            LinkRow(Glyph.Rss, s.title, selected == s.id) { selected = if (selected == s.id) null else s.id }
            Note(listOf(s.folderNames.joinToString(" ・ "), if (s.render) "JS" else "フィード / HTML", s.status).filter { it.isNotBlank() }.joinToString(" ・ "))
            if (s.id == selected) {
                Note(s.url)
                var folder by rememberSaveable(s.id, s.folderNames) { mutableStateOf(s.folderNames.joinToString("\n")) }
                val names = folder.lines().map { it.trim() }.filter { it.isNotBlank() }.distinct()
                OutlinedTextField(folder, { folder = it }, label = { Text("フォルダ（1行に1つ）") }, modifier = Modifier.fillMaxWidth())
                OutlinedButton({ m.source(s, "folder", JsonArray(names.map { JsonPrimitive(it) })) },
                    enabled = s.folderNames != names && names.size <= 50 && names.all { it.length <= 300 }) { Text("フォルダを変更") }
                Toggle("ミュート", s.muted) { m.source(s, "sourceMuted", JsonPrimitive(it)) }
                Toggle("外部送信を禁止", s.blocked) { m.source(s, "blocked", JsonPrimitive(it)) }
                FlowRow {
                    TextButton({ m.post("/refresh", json("id" to s.id)) }, enabled = m.busy == 0) { Text("今すぐ取得") }
                    TextButton({ m.startSubscribe(s) }) { Text("抽出を修正") }
                    TextButton({ stop = s }) { Text("購読を停止", color = colors.error) }
                }
            }
        }
    }
    stop?.let { s -> Confirm("購読を停止", "「${s.title}」の巡回を止めます。", "停止", { stop = null }) {
        m.source(s, "unsubscribe", JsonPrimitive(true))
    } }
}
