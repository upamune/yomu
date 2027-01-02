package app.yomu

import android.content.ClipData
import android.content.ClipboardManager
import android.os.SystemClock
import androidx.compose.foundation.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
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
    "plamo" -> "PLaMo 翻訳"
    "ollama-cloud" -> "Ollama Cloud"
    "fireworks" -> "Fireworks"
    "mock" -> "動作確認用"
    else -> id
}

@Composable
private fun SettingsDisclosure(title: String, expanded: Boolean, onClick: () -> Unit) {
    OutlinedButton(
        onClick,
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .semantics { stateDescription = if (expanded) "展開済み" else "折りたたみ済み" },
        shape = MaterialTheme.shapes.small,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.onSurface)
    ) {
        Text(title, Modifier.weight(1f))
        Icon(if (expanded) Glyph.ChevronUp else Glyph.ChevronDown, null)
    }
}

@Composable
internal fun Preferences(m: ReaderModel) {
    val s = m.data.settings
    var confirm by remember { mutableStateOf("") }
    var learningOpen by rememberSaveable { mutableStateOf(false) }
    var syncOpen by rememberSaveable { mutableStateOf(false) }
    Screen("設定", m) {
        Note(m.origin.orEmpty())
        LinkRow(Glyph.SlidersHorizontal, "AI の設定") { m.navigate("aiSettings") }
        LinkRow(Glyph.Clock, "定時便と外部配信") { m.navigate("delivery") }
        LinkRow(Glyph.MonitorSmartphone, "端末の管理") { m.navigate("devices") }
        Toggle("配信元アイコンと写真を表示", m.reading.images) { m.update(m.reading.copy(images = it)) }
        HorizontalDivider()
        SettingsDisclosure("関心の学習", learningOpen) { learningOpen = !learningOpen }
        if (learningOpen) {
            Toggle("スターと強調を自動で付ける", s.enabled) { m.settings(json("enabled" to it)) }
            Note("自分で付けたスターと強調は残ります。過去の評価の影響が半分になるまでの期間を選べます。")
            Choices(listOf("7" to "7 日", "21" to "21 日", "60" to "60 日"), s.days.toString()) { m.settings(json("days" to it.toInt())) }
            LinkRow(Glyph.ChartColumn, "スターと強調を隠して評価する") { m.navigate("sample") }
            DestructiveAction("評価履歴をすべて削除") { confirm = "history" }
        }
        SettingsDisclosure(
            "同期とサインアウト" + if (!syncOpen && m.pending > 0) "（未送信 ${m.pending}）" else "",
            syncOpen
        ) { syncOpen = !syncOpen }
        if (syncOpen) {
            LinkRow(Glyph.RefreshCw, "今すぐ同期", count = "未送信 ${m.pending}") { m.sync() }
        }
        if (m.conflicts.isNotEmpty()) LinkRow(Glyph.GitCompare, "競合を確認", count = "${m.conflicts.size} 件") { m.navigate("conflicts") }
        if (syncOpen) {
            DestructiveAction("サインアウト") { confirm = "logout" }
        }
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
            DestructiveAction("停止する") { deleting = row }
        }
        deleting?.let { row -> Confirm("定時便を停止", "「${row.title}」の発行を停止します。", "停止", { deleting = null }) { m.removeSeries(row.id) } }
        HorizontalDivider()
        Section("本人専用 RSS")
        Note("この端末の失効で無効になります。URL を他人と共有しないでください。")
        FlowRow {
            OutlinedButton({ m.rss(false) }) { Text("検索「${m.reading.query.ifBlank { "すべて" }}」") }
            OutlinedButton({ m.rss(true) }) { Text("定時便") }
        }
        m.secret?.let { SelectionContainer { Text(it) } }
        Section("配信履歴")
        if (m.data.deliveries.isEmpty()) Note("配信の記録はありません。")
        m.data.deliveries.sortedByDescending { it.at }.forEach { d ->
            val status = mapOf("accepted" to "受理", "sending" to "送信中", "queued" to "送信待ち", "held" to "保留", "failed" to "失敗")
            HorizontalDivider()
            Note("${stamp(d.at)} ・ ${d.channel} ・ ${status[d.status] ?: d.status}")
            Text(d.title)
            if (d.status in listOf("held", "failed")) OutlinedButton({ retry = d }) { Text("再送する") }
        }
    }
    if (confirm) Confirm("配信設定を更新", "送信先はサーバーに設定済みのものに限られます。宛先を確認しましたか？", "保存", { confirm = false }, ::apply)
    retry?.let { d -> Confirm("再送を確認", "「${d.title}」はすでに届いている可能性があります。受信先を確認してください。", "再送", { retry = null }) {
        m.post("/retry", json("id" to d.id))
    } }
}

private data class RegistrationCode(val value: String, val until: Long)

@Composable
private fun IssueCode(m: ReaderModel) {
    var ticket by remember { mutableStateOf<RegistrationCode?>(null) }
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = colors.surfaceContainerLow) {
        Column(Modifier.padding(Space.lg), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Space.md)) {
            Text("新しい端末を追加", fontSize = 17.sp, fontWeight = FontWeight.Bold)
            val current = ticket
            if (current == null) {
                Note("自分のスマートフォンやブラウザーで同じライブラリを開けます。コードは5分間、1回だけ使えます。")
            } else {
                key(current) { RegistrationTicket(current) }
            }
            val issue = {
                val until = SystemClock.elapsedRealtime() + 300_000L
                m.issueCode { ticket = RegistrationCode(it, until) }
            }
            if (current == null) {
                Button(issue, enabled = m.busy == 0) {
                    Icon(Glyph.QrCode, null, Modifier.size(20.dp))
                    Spacer(Modifier.width(Space.sm))
                    Text("ワンタイムコードを発行")
                }
            } else {
                OutlinedButton(issue, enabled = m.busy == 0) { Text("再発行") }
                Note("再発行すると、前のコードは使えなくなります。")
            }
        }
    }
}

@Composable
private fun RegistrationTicket(ticket: RegistrationCode) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    fun remaining() = (ticket.until - SystemClock.elapsedRealtime() + 999) / 1000
    var left by remember { mutableLongStateOf(remaining()) }
    LaunchedEffect(ticket) {
        while (left > 0) {
            delay(1000)
            left = remaining()
        }
    }
    if (left <= 0) {
        Note("有効期限が切れました。もう一度発行してください。")
        return
    }
    Note("新しい端末で QR コードを読み取るか、下の16文字を入力してください。")
    val bitmap = remember(ticket) { BarcodeEncoder().encodeBitmap(ticket.value, BarcodeFormat.QR_CODE, 480, 480) }
    Image(bitmap.asImageBitmap(), "登録用 QR コード", Modifier.size(184.dp))
    SelectionContainer {
        Text(ticket.value.chunked(4).joinToString(" "), fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold, fontSize = 19.sp)
    }
    Note("残り %d:%02d · 1回のみ有効".format(left / 60, left % 60))
    OutlinedButton({
        val clip = ClipData.newPlainText("ワンタイムコード", ticket.value)
        clip.description.extras = android.os.PersistableBundle().apply {
            putBoolean("android.content.extra.IS_SENSITIVE", true)
        }
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
        copied = true
    }) { Text(if (copied) "コピーしました" else "コードをコピー") }
}

@Composable
internal fun Devices(m: ReaderModel) {
    var revoke by remember { mutableStateOf<Device?>(null) }
    Screen("端末の管理", m) {
        IssueCode(m)
        Section("登録済みの端末")
        m.devices.forEach { d ->
            HorizontalDivider()
            Text(d.name)
            if (d.id == m.deviceId) Note("この端末")
            else DestructiveAction("失効させる") { revoke = d }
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
                OutlinedButton({ m.resolve(op, false) }) { Text("サーバーの値を使う") }
                OutlinedButton({ m.resolve(op, true) }, enabled = article != null) { Text("この端末の値を再送") }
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
    Screen("要約と翻訳の自動生成", m, {
        TextButton(enabled = m.busy == 0 && (!active || (available.isNotEmpty() && provider in settings.generalProviders)), onClick = {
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
            ProviderPicker(settings.generalProviders, provider, optional = true) { provider = it }
        }
        if (settings.generalProviders.isEmpty()) Note("サーバーで AI の接続先を有効にしてください。")
        if (active) {
            val summary = summaryProfile?.name ?: providerLabel(provider)
            val translation = translationProfile?.name ?: providerLabel(provider)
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
