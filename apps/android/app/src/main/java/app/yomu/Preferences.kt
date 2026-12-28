package app.yomu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder
import kotlinx.serialization.json.*
import java.text.NumberFormat
import java.time.ZoneId

internal fun providerLabel(id: String) = when (id) {
    "chatgpt" -> "ChatGPT（Codex）"
    "claude" -> "Claude（Claude Code）"
    "gemini" -> "Gemini（Antigravity）"
    "ollama" -> "Ollama"
    "ollama-cloud" -> "Ollama Cloud"
    "fireworks" -> "Fireworks"
    "mock" -> "動作確認用"
    else -> id
}

@Composable
internal fun Preferences(m: ReaderModel) {
    val s = m.data.settings
    var confirm by remember { mutableStateOf("") }
    Screen("設定", m) {
        Note(m.origin.orEmpty())
        LinkRow(Icons.Outlined.Sync, "今すぐ同期", count = "未送信 ${m.pending}") { m.sync() }
        LinkRow(Icons.Outlined.Tune, "AI の設定") { m.navigate("profiles") }
        Section("AI プロバイダー")
        if (s.providers.isEmpty()) {
            Note("このサーバーに接続先がありません。サーバーで AI の接続先を有効にしてから同期してください。")
        } else {
            Note("「AI の設定」で標準にした質問・翻訳・Wiki に、この端末で使う接続先です。")
            if (m.preferredProvider == null) Note("前に選んだ接続先が使えません。別の AI を選んでください。")
            Choices(s.providers.map { it to providerLabel(it) }, m.preferredProvider, m::chooseProvider)
        }
        HorizontalDivider()
        LinkRow(Icons.Outlined.Difference, "競合を確認", count = "${m.conflicts.size} 件") { m.navigate("conflicts") }
        LinkRow(Icons.Outlined.Schedule, "定時便・メール・Webhook") { m.navigate("delivery") }
        LinkRow(Icons.Outlined.Devices, "端末の登録・失効") { m.navigate("devices") }
        Toggle("配信元アイコンと写真を表示", m.reading.images) { m.update(m.reading.copy(images = it)) }
        HorizontalDivider()
        LinkRow(Icons.Outlined.Translate, "RSS の要約と翻訳", count = if (s.rss.provider.isBlank()) "オフ" else "オン") {
            m.navigate("rssAI")
        }
        HorizontalDivider()
        Section("あとで読む")
        val later = s.later
        fun setLater(options: LaterOptions) = m.settings(json("later" to wire.encodeToJsonElement(options)))
        s.ai.forUse("selection")?.let {
            Note("記事の選別　${it.description}\n自動保存が有効な間、見出し・抜粋・関心スコア・同じ話題の既読有無を送ります。")
        }
        Note("RSS の新着から取得ごとに上位 3 件まで追加します。関心の学習を停止すると手動のみになります。")
        Choices(listOf("0" to "手動", "80" to "80 点以上", "55" to "55 点以上"), later.minimum.toString()) {
            setLater(later.copy(minimum = it.toInt()))
        }
        if (s.providers.isNotEmpty() || later.provider.isNotEmpty()) {
            Note("要点・話題・質問例を作るため、今後手動・自動で保存する記事の冒頭最大 8,000 文字を選んだ AI に送ります。利用料が発生する場合があります。")
            val assigned = s.ai.forUse("laterSummary")
            val choices = assigned?.let { listOf(later.provider.ifEmpty { it.provider } to it.description) }
                ?: s.providers.map { it to providerLabel(it) }
            Choices(listOf("" to "送信しない") + choices, later.provider) {
                setLater(later.copy(provider = it))
            }
        }
        HorizontalDivider()
        Section("ピックアップ")
        Toggle("スターと強調を自動で付ける", s.enabled) { m.settings(json("enabled" to it)) }
        Note("自分で付けたスターと強調は残ります。過去の評価の影響が半分になるまでの期間を選べます。")
        Choices(listOf("7" to "7 日", "21" to "21 日", "60" to "60 日"), s.days.toString()) { m.settings(json("days" to it.toInt())) }
        LinkRow(Icons.Outlined.Assessment, "スターと強調を隠して評価する") { m.navigate("sample") }
        TextButton({ confirm = "history" }) { Text("評価履歴をすべて削除", color = colors.error) }
        HorizontalDivider()
        TextButton({ confirm = "logout" }) { Text("サインアウト", color = colors.error) }
        DebugControls(m)
    }
    if (confirm == "history") Confirm("評価履歴を削除", "全端末の評価履歴が消えます。", "削除", { confirm = "" }) {
        m.post("/history/clear")
    }
    if (confirm == "logout") Confirm("サインアウト", "この端末の記事・鍵・未送信の操作 ${m.pending} 件を消去します。", "消去", { confirm = "" }) {
        m.logout()
    }
}

@Composable
private fun RouteOptions(title: String, value: Route, change: (Route) -> Unit) {
    HorizontalDivider()
    Toggle(title, value.enabled) { change(value.copy(enabled = it)) }
    Choices(listOf("instant" to "新着ごと", "edition" to "定時便"), value.mode) { change(value.copy(mode = it)) }
    Choices(listOf("all" to "すべて", "picks" to "スターと強調", "stars" to "スターのみ"), value.filter) { change(value.copy(filter = it)) }
}

@Composable
internal fun DeliveryOptions(m: ReaderModel) {
    val s = m.data.settings
    var weekdays by rememberSaveable { mutableStateOf(s.weekdays) }
    var times by rememberSaveable { mutableStateOf(s.times.joinToString(", ")) }
    var zone by rememberSaveable { mutableStateOf(s.zone) }
    var email by remember { mutableStateOf(s.email) }
    var webhook by remember { mutableStateOf(s.webhook) }
    var retry by remember { mutableStateOf<Delivery?>(null) }
    var confirm by remember { mutableStateOf(false) }
    val parts = times.split(',', '、').map { it.trim() }.filter { it.isNotBlank() }.distinct().sorted()
    val valid = parts.size <= 48 && parts.all { Regex("([01]\\d|2[0-3]):[0-5]\\d").matches(it) } &&
        runCatching { ZoneId.of(zone.trim()) }.isSuccess
    fun apply() {
        m.settings(json("times" to wire.encodeToJsonElement(parts), "weekdays" to wire.encodeToJsonElement(weekdays),
            "zone" to zone.trim(), "email" to wire.encodeToJsonElement(email), "webhook" to wire.encodeToJsonElement(webhook)))
    }
    Screen("配信設定", m) {
        Section("アプリ内の定時便")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.tight)) {
            listOf("日", "月", "火", "水", "木", "金", "土").forEachIndexed { i, label ->
                FilterChip(i in weekdays, { weekdays = if (i in weekdays) weekdays - i else weekdays + i }, { Text(label) })
            }
        }
        Field("時刻（07:30, 12:15 など）", times, { times = it })
        Field("タイムゾーン", zone, { zone = it })
        if (!valid) Text("曜日別の時刻は 24 時間表記、地域は Asia/Tokyo などの形式です。", color = colors.error)
        RouteOptions("メール", email) { email = it }
        RouteOptions("Webhook", webhook) { webhook = it }
        Note("有効にすると、サーバーに登録した本人用の宛先へ見出しや原文リンクが届きます。")
        Button({ if (email.enabled || webhook.enabled) confirm = true else apply() }, enabled = valid && m.busy == 0) { Text("配信設定を保存") }
        HorizontalDivider()
        Section("別の定時便を追加")
        var name by rememberSaveable { mutableStateOf("") }
        var query by rememberSaveable { mutableStateOf("") }
        var folder by rememberSaveable { mutableStateOf("") }
        var kind by rememberSaveable { mutableStateOf("new") }
        Field("便の名前", name, { name = it.take(150) })
        Choices(listOf("new" to "新着", "saved" to "あとで読むに追加"), kind) { kind = it }
        Field("フォルダ（空なら全件）", folder, { folder = it })
        Field("検索条件", query, { query = it })
        Choices(s.searches.map { it to it }, query) { query = it }
        Note("上で選んだ曜日・時刻・地域を使います。")
        OutlinedButton({
            m.createSeries(json("title" to name.trim(), "folder" to folder.takeIf { it.isNotBlank() }, "query" to query,
                "kind" to kind, "times" to wire.encodeToJsonElement(parts), "weekdays" to wire.encodeToJsonElement(weekdays), "zone" to zone.trim()))
        }, enabled = valid && name.isNotBlank() && m.busy == 0 && parts.isNotEmpty() && weekdays.isNotEmpty()) { Text("定時便を追加") }
        var deleting by remember { mutableStateOf<Series?>(null) }
        m.series.forEach { row ->
            Text(row.title)
            Note(listOfNotNull(if (row.kind == "saved") "あとで読む" else "新着", row.folder, row.query, row.weekdays.joinToString("") { "日月火水木金土"[it].toString() }, row.times.joinToString(), row.zone).filter { it.isNotBlank() }.joinToString(" ・ "))
            TextButton({ deleting = row }) { Text("停止する", color = colors.error) }
        }
        deleting?.let { row -> Confirm("定時便を停止", "「${row.title}」の発行を停止します。", "停止", { deleting = null }) { m.removeSeries(row.id) } }
        HorizontalDivider()
        Section("本人専用 RSS")
        Note("この端末の失効で無効になります。URL を他人と共有しないでください。")
        FlowRow {
            TextButton({ m.rss(false) }) { Text("検索「${m.reading.query.ifBlank { "すべて" }}」") }
            TextButton({ m.rss(true) }) { Text("定時便") }
        }
        m.secret?.let { SelectionContainer { Text(it) } }
        Section("配信履歴")
        if (m.data.deliveries.isEmpty()) Note("配信の記録はありません。")
        m.data.deliveries.sortedByDescending { it.at }.forEach { d ->
            val status = mapOf("accepted" to "受理", "sending" to "送信中", "queued" to "送信待ち", "held" to "保留", "failed" to "失敗")
            HorizontalDivider()
            Note("${stamp(d.at)} ・ ${d.channel} ・ ${status[d.status] ?: d.status}")
            Text(d.title)
            if (d.status in listOf("held", "failed")) TextButton({ retry = d }) { Text("再送する") }
        }
    }
    if (confirm) Confirm("配信設定を更新", "送信先はサーバーに設定済みのものに限られます。宛先を確認しましたか？", "保存", { confirm = false }, ::apply)
    retry?.let { d -> Confirm("再送を確認", "「${d.title}」はすでに届いている可能性があります。受信先を確認してください。", "再送", { retry = null }) {
        m.post("/retry", json("id" to d.id))
    } }
}

@Composable
internal fun Devices(m: ReaderModel) {
    var revoke by remember { mutableStateOf<Device?>(null) }
    Screen("端末の管理", m) {
        Button(m::code, enabled = m.busy == 0) { Text("登録コードを発行") }
        m.secret?.let { code ->
            Note("自分の端末だけで利用できる使い切りコードです。")
            val bitmap = remember(code) { BarcodeEncoder().encodeBitmap(code, BarcodeFormat.QR_CODE, 480, 480) }
            Image(bitmap.asImageBitmap(), "登録用 QR コード", Modifier.size(210.dp))
            SelectionContainer { Text(code) }
        }
        m.devices.forEach { d ->
            HorizontalDivider()
            Text(d.name)
            if (d.id == m.deviceId) Note("この端末")
            else TextButton({ revoke = d }) { Text("失効させる", color = colors.error) }
        }
    }
    revoke?.let { device -> Confirm("端末を失効", "「${device.name}」からの接続を拒否します。", "失効", { revoke = null }) {
        m.revoke(device.id)
    } }
}

@Composable
internal fun Rating(m: ReaderModel) {
    Screen("記事の評価", m) {
        Note("まだ評価していない記事を無作為に表示します。")
        m.sample?.let { sample ->
            Section(sample.title)
            Note(sample.source)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.sm)) {
                Button({ m.rate(sample.id, true) }, enabled = m.busy == 0) { Text("読みたい") }
                OutlinedButton({ m.rate(sample.id, false) }, enabled = m.busy == 0) { Text("今は違う") }
            }
        }
        Section("週ごとの変化")
        val percent = NumberFormat.getPercentInstance()
        m.weeks.forEach { w ->
            Text("${w.week} ・ ${w.count}件")
            Note("的中率 ${w.precision?.let(percent::format) ?: "—"} ・ 見逃し率 ${w.miss?.let(percent::format) ?: "—"} ・ 新着順との差 ${w.lift?.let(percent::format) ?: "—"}")
        }
    }
}

@Composable
internal fun Conflicts(m: ReaderModel) {
    Screen("同期の競合", m) {
        if (m.conflicts.isEmpty()) Note("競合はありません。")
        m.conflicts.forEach { op ->
            val article = m.data.articles.find { it.id == op.target }
            val server = article?.let { wire.encodeToJsonElement(it).jsonObject[op.field] }
            Section(article?.title ?: op.target)
            Note("${op.field} ・ サーバー ${server ?: "値なし"}")
            Text("この端末 ${op.value}")
            FlowRow {
                TextButton({ m.resolve(op, false) }) { Text("サーバーの値を使う") }
                TextButton({ m.resolve(op, true) }, enabled = article != null) { Text("この端末の値を再送") }
            }
            HorizontalDivider()
        }
    }
}

@Composable
internal fun RssPreferences(m: ReaderModel) {
    val settings = m.data.settings
    val feeds = remember(m.data.sources) {
        m.data.sources.filter { !it.single && !it.blocked && it.status != "停止" && '…' !in it.url }.sortedBy { it.title }
    }
    val folders = remember(feeds) { feeds.flatMap { it.folderNames }.distinct().sorted() }
    var provider by rememberSaveable { mutableStateOf(settings.rss.provider) }
    var selected by rememberSaveable { mutableStateOf(settings.rss.feeds) }
    var groups by rememberSaveable { mutableStateOf(settings.rss.folders) }
    var unread by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val available = feeds.filter { it.id in selected || it.folderNames.any(groups::contains) }
    val active = provider.isNotBlank()
    Screen("RSS の要約と翻訳", m, {
        TextButton(enabled = m.busy == 0 && (!active || (available.isNotEmpty() && provider in settings.providers)), onClick = {
            val options = RssOptions(provider, selected, groups)
            m.settings(json("rss" to wire.encodeToJsonElement(options), "prepareUnread" to (active && unread))) {
                m.back()
            }
        }) { Text("保存") }
    }) {
        Note("あとで読むに追加しなくても、新着記事の日本語要約と訳文を用意します。")
        val summaryProfile = settings.ai.forUse("rssSummary")
        val translationProfile = settings.ai.forUse("rssTranslation")
        if (summaryProfile != null && translationProfile != null) {
            Toggle("自動生成", active) { provider = if (it) summaryProfile.provider else "" }
        } else {
            if (summaryProfile != null || translationProfile != null) Note("標準の AI 接続先")
            Choices(listOf("" to "オフ") + settings.providers.map { it to providerLabel(it) }, provider) { provider = it }
        }
        if (settings.providers.isEmpty()) Note("サーバーで AI の接続先を有効にしてください。")
        if (active) {
            val summary = summaryProfile?.description ?: providerLabel(provider)
            val translation = translationProfile?.description ?: providerLabel(provider)
            Note("要約　$summary\n翻訳　$translation")
            Note("選んだ配信元の本文を送信します。利用料が発生する場合があります。")
            Toggle("今ある未読記事も対象にする", unread) { unread = it }
            HorizontalDivider()
            Section("対象の配信元　${available.size} 件")
            if (feeds.isEmpty()) Note("自動生成できる配信元がありません。購読と AI の送信許可を確認してください。")
            if (feeds.size > 8) Field("配信元を検索", query, { query = it })
            val names = (folders + groups).distinct().filter { it.contains(query, true) }
            if (names.isNotEmpty()) Section("フォルダ")
            names.forEach { name ->
                Toggle(name, name in groups) { groups = if (it) groups + name else groups - name }
            }
            if (feeds.isNotEmpty()) Section("フィード")
            feeds.filter { it.title.contains(query, true) }.forEach { feed ->
                val inherited = feed.folderNames.any(groups::contains)
                val label = (listOf(feed.title) + feed.folderNames).joinToString(" · ")
                Toggle(label, inherited || feed.id in selected, enabled = !inherited) {
                    selected = if (it) selected + feed.id else selected - feed.id
                }
            }
        }
    }
}
