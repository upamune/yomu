package app.yomu

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.encodeToJsonElement
import java.util.UUID

private data class Task(val id: String, val title: String, val icon: ImageVector)
private val decisionModels = listOf("clef-2:cloud" to "Clef 2", "clef:cloud" to "Clef")
private val rssTasks = listOf(
    Task("rssSummary", "RSS の要約", Icons.Outlined.RssFeed),
    Task("rssTranslation", "RSS の翻訳", Icons.Outlined.Translate)
)
private val laterTasks = listOf(
    Task("selection", "記事の選別", Icons.Outlined.FilterList),
    Task("laterSummary", "あとで読むの要約", Icons.Outlined.BookmarkBorder)
)
private val editionTasks = listOf(
    Task("edition", "定時便の要約", Icons.Outlined.Schedule)
)
private val manualTasks = listOf(
    Task("translation", "記事の翻訳", Icons.Outlined.MenuBook),
    Task("article", "記事への質問", Icons.Outlined.ChatBubbleOutline),
    Task("library", "ライブラリへの質問", Icons.Outlined.LocalLibrary),
    Task("wiki", "Wiki の編集", Icons.Outlined.EditNote)
)
private val standardTasks = listOf(Task("default", "標準プロファイル", Icons.Outlined.Layers))
private val tasks = standardTasks + manualTasks + rssTasks + laterTasks + editionTasks
private fun AiConfig.uses(id: String) = tasks.filter { assignments[it.id] == id }.map { it.title }

@Composable
internal fun AiSettings(m: ReaderModel) {
    val settings = m.data.settings
    var snapshot by rememberSaveable { mutableStateOf(wire.encodeToString(settings.ai)) }
    val editing = remember(snapshot) { wire.decodeFromString<AiConfig>(snapshot) }
    var usage by rememberSaveable { mutableStateOf<String?>(null) }
    val task = tasks.find { it.id == usage }
    var editor by rememberSaveable { mutableStateOf<String?>(null) }
    val draft = remember(editor) { editor?.let { wire.decodeFromString<AiProfile>(it) } }
    // The list tracks live sync. Freeze a revision only for a pending edit.
    val ai = if (task == null && draft == null) settings.ai else editing
    fun begin(profile: AiProfile) {
        snapshot = wire.encodeToString(ai)
        editor = wire.encodeToString(profile)
    }
    val back: () -> Unit = {
        when {
            draft != null -> editor = null
            task != null -> usage = null
            else -> m.back()
        }
    }
    val save: (AiConfig) -> Unit = { value ->
        m.settings(json("ai" to wire.encodeToJsonElement(value))) {
            snapshot = wire.encodeToString(m.data.settings.ai)
            editor = null
            usage = null
            m.translation = TranslatedText()
        }
    }
    val title = when {
        draft != null -> if (draft.id.isBlank()) "新しいプロファイル" else "プロファイルを編集"
        else -> task?.title ?: "AI の設定"
    }
    BackHandler(onBack = back)
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize()) {
        Header(title, back)
        HorizontalDivider()
        key(task, draft != null) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Space.lg),
                verticalArrangement = Arrangement.spacedBy(Space.md)) {
                if (draft != null) {
                    ProfileEditor(ai, task, draft, settings, m.busy == 0, save)
                } else {
                    if (task == null) {
                        TaskList(m) { snapshot = wire.encodeToString(ai); usage = it }
                        Section("プロファイル")
                    } else {
                        Note(when (task.id) {
                            "default" -> "個別に指定していない翻訳・質問・Wiki と、有効にした RSS・保存時の要約に使います。選別と定時便には適用しません。"
                            "selection" -> {
                                val status = if (settings.enabled && settings.later.minimum > 0) "自動保存はオンです。"
                                    else "自動保存は停止中です。「自動保存と要約」と、設定の「ピックアップ」を確認してください。"
                                status + "標準ではサーバー内で選別します。Clef を選ぶと取得ごとに最大 12 件の見出し・抜粋・関心スコア・同じ話題の既読有無を Ollama Cloud に送ります。利用料が発生する場合があります。"
                            }
                            "edition" -> "選ぶと定時便の発行時に先頭の記事を送信して要約します。標準ではサーバーの設定に従います。"
                            "rssSummary", "rssTranslation" -> "「要約と翻訳の自動生成」で有効にした配信元の新着記事に使います。"
                            "laterSummary" -> "「自動保存と要約」で要約を有効にすると、これから保存する記事に使います。"
                            else -> "この操作で最初に使うプロファイルを選びます。"
                        })
                        if (task.id == "default") ai.forUse(task.id)?.let { profile ->
                            LinkRow(Icons.Outlined.Edit, "標準プロファイルを編集") { begin(profile) }
                        }
                        val reset = if (task.id == "default") "指定しない" else "標準"
                        LinkRow(Icons.Outlined.Tune, reset, task.id !in ai.assignments) {
                            if (m.busy == 0) save(ai.assign(task.id, null))
                        }
                    }
                    ai.profiles.filter { p -> task == null || (task.id == "selection") == decisionModels.any { it.first == p.model } }.forEach { profile ->
                        val active = task != null && ai.assignments[task.id] == profile.id
                        ListItem(headlineContent = { Text(profile.name) },
                            supportingContent = { Text(profile.description) },
                            trailingContent = {
                                if (task == null) Note("${ai.uses(profile.id).size} 用途")
                                else if (active) Icon(Icons.Outlined.Check, "選択中", tint = colors.primary)
                                else if (profile.provider !in settings.providers) Note("利用不可")
                            },
                            modifier = Modifier.clickable(enabled = m.busy == 0 && (task == null || profile.provider in settings.providers)) {
                                if (task == null) begin(profile)
                                else save(ai.assign(task.id, profile.id))
                            })
                    }
                    if (task?.id == "selection") {
                        if ("ollama-cloud" in settings.providers) {
                            LinkRow(Icons.Outlined.Add, "Clef で選別する", count = "Ollama Cloud") {
                                begin(AiProfile("", "Clef 2", "ollama-cloud", "clef-2:cloud"))
                            }
                        } else Note("サーバーで Ollama Cloud に接続すると Clef 2 を選べます。")
                    } else if (settings.providers.isEmpty()) {
                        Note("サーバーで AI プロバイダーを接続すると、プロファイルを作れます。")
                    } else {
                        LinkRow(Icons.Outlined.Add, "新しいプロファイル") {
                            begin(AiProfile("", "", settings.providers.first(), ""))
                        }
                        task?.let { ai.forUse(it.id) }?.let { current ->
                            LinkRow(Icons.Outlined.ContentCopy, "現在の設定を複製して編集") {
                                begin(current.copy(id = "", name = current.name + " のコピー"))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TaskList(m: ReaderModel, select: (String) -> Unit) {
    val s = m.data.settings
    TaskRows(standardTasks, s, select)
    if (s.providers.isEmpty()) {
        Note("このサーバーに接続先がありません。サーバーで AI の接続先を有効にしてから同期してください。")
    } else if ("default" !in s.ai.assignments) {
        Note("この端末の標準")
        if (m.preferredProvider == null) Note("前に選んだ接続先が使えません。別の AI を選んでください。")
        Choices(s.providers.map { it to providerLabel(it) }, m.preferredProvider, m::chooseProvider)
    }
    Section("読む・調べる")
    TaskRows(manualTasks, s, select)
    Section("RSS")
    val scope = if (s.rss.provider.isEmpty()) "オフ" else "フォルダ ${s.rss.folders.size} ・ フィード ${s.rss.feeds.size}"
    AutomationRow("要約と翻訳の自動生成", scope) { m.navigate("rssAI") }
    TaskRows(rssTasks, s, select)
    Section("あとで読む")
    val threshold = if (s.enabled && s.later.minimum > 0) "${s.later.minimum} 点以上" else "手動"
    val summary = if (s.later.provider.isEmpty()) "要約オフ" else "要約オン"
    AutomationRow("自動保存と要約", "$threshold ・ $summary") { m.navigate("laterAI") }
    TaskRows(laterTasks, s, select)
    Section("定時便")
    TaskRows(editionTasks, s, select)
}

@Composable
private fun AutomationRow(title: String, status: String, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = open).heightIn(min = ReaderSize.androidTouch),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Tune, null, Modifier.size(19.dp), tint = colors.primary)
        Column(Modifier.weight(1f).padding(horizontal = Space.sm)) {
            Text(title, color = colors.primary)
            Note(status)
        }
        Icon(Icons.Outlined.ChevronRight, null, tint = colors.onSurfaceVariant)
    }
}

private fun Settings.standard(use: String) = when (use) {
    "selection" -> "サーバー内で選別"
    "edition" -> "サーバーの設定"
    "rssSummary", "rssTranslation" -> providerLabel(rss.provider)
    "laterSummary" -> providerLabel(later.provider)
    else -> ""
}

@Composable
private fun TaskRows(group: List<Task>, settings: Settings, select: (String) -> Unit) {
    Column {
        group.forEach { task ->
            val p = settings.ai.forUse(task.id)
            val detail = when {
                p == null -> settings.standard(task.id)
                p.provider !in settings.providers -> "利用不可"
                else -> p.description
            }
            Row(Modifier.fillMaxWidth().clickable { select(task.id) }.heightIn(min = 56.dp)
                .padding(vertical = Space.sm), verticalAlignment = Alignment.CenterVertically) {
                Icon(task.icon, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
                Text(task.title, Modifier.weight(1.2f).padding(horizontal = Space.sm),
                    fontSize = ReaderType.summary, fontWeight = FontWeight.Medium)
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                    val label = when {
                        p == null -> if (task.id == "default") "未設定" else "標準"
                        task.id !in settings.ai.assignments -> "標準 · ${p.name}"
                        else -> p.name
                    }
                    Text(label, fontSize = ReaderType.summary, textAlign = TextAlign.End)
                    if (detail.isNotEmpty()) Text(detail, color = colors.onSurfaceVariant,
                        fontSize = ReaderType.meta, textAlign = TextAlign.End)
                }
            }
            HorizontalDivider()
        }
    }
}

@Composable
internal fun LaterPreferences(m: ReaderModel) {
    val s = m.data.settings
    var minimum by rememberSaveable { mutableIntStateOf(s.later.minimum) }
    var provider by rememberSaveable { mutableStateOf(s.later.provider) }
    Screen("自動保存と要約", m, {
        TextButton(enabled = m.busy == 0, onClick = {
            val options = LaterOptions(minimum, provider)
            m.settings(json("later" to wire.encodeToJsonElement(options))) { m.back() }
        }) { Text("保存") }
    }) {
        Section("RSS の新着から自動で追加")
        s.ai.forUse("selection")?.let {
            Note("記事の選別　${it.description}\n自動保存が有効な間、見出し・抜粋・関心スコア・同じ話題の既読有無を送ります。")
        }
        Note("RSS の新着から取得ごとに上位 3 件まで追加します。ピックアップの自動付与を停止すると手動のみになります。")
        Choices(listOf("0" to "手動", "80" to "80 点以上", "55" to "55 点以上"), minimum.toString()) {
            minimum = it.toInt()
        }
        if (s.providers.isNotEmpty() || provider.isNotEmpty()) {
            Section("要点・話題・質問例")
            Note("今後手動・自動で保存する記事の冒頭最大 8,000 文字を選んだ AI に送ります。利用料が発生する場合があります。")
            val assigned = s.ai.forUse("laterSummary")
            val choices = assigned?.let { listOf(provider.ifEmpty { it.provider } to it.description) }
                ?: s.providers.map { it to providerLabel(it) }
            Choices(listOf("" to "送信しない") + choices, provider) {
                provider = it
            }
        }
    }
}

@Composable
private fun ProfileEditor(ai: AiConfig, task: Task?, initial: AiProfile, settings: Settings, idle: Boolean, save: (AiConfig) -> Unit) {
    val providers = settings.providers
    var name by rememberSaveable { mutableStateOf(initial.name) }
    var provider by rememberSaveable { mutableStateOf(initial.provider) }
    var model by rememberSaveable { mutableStateOf(initial.model) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val uses = ai.uses(initial.id)
    Field("名前", name, { name = it })
    if (task?.id == "selection" || decisionModels.any { it.first == initial.model }) {
        Note("記事の選別 · Ollama Cloud")
        Choices(decisionModels, model) { model = it }
    } else {
        Note("プロバイダー")
        Choices(providers.map { it to providerLabel(it) }, provider) {
            if (provider != it) { provider = it; model = "" }
        }
        key(provider) {
            TextModel(settings.models[provider].orEmpty(), model) { model = it }
        }
    }
    if (uses.isNotEmpty()) Note("変更先（${uses.size} 用途）　${uses.joinToString("、")}")
    Button({
        val profile = AiProfile(initial.id.ifEmpty { UUID.randomUUID().toString() }, name.trim(), provider, model.trim())
        val profiles = if (initial.id.isEmpty()) ai.profiles + profile else ai.profiles.map { if (it.id == profile.id) profile else it }
        val next = ai.copy(profiles = profiles)
        save(if (task == null) next else next.assign(task.id, profile.id))
    }, Modifier.fillMaxWidth(), enabled = idle && provider in providers && name.isNotBlank() && model.isNotBlank()) {
        Text(if (task == null || initial.id.isNotEmpty()) "保存" else "作成して選択")
    }
    if (initial.id.isNotEmpty() && uses.isEmpty()) {
        TextButton({ deleting = true }, enabled = idle) { Text("プロファイルを削除", color = colors.error) }
        if (deleting) Confirm("プロファイルを削除", initial.name, "削除", { deleting = false }) {
            deleting = false
            save(ai.copy(profiles = ai.profiles - initial))
        }
    }
}

@Composable
private fun TextModel(models: List<String>, value: String, change: (String) -> Unit) {
    var custom by rememberSaveable { mutableStateOf(value.isNotEmpty() && value !in models) }
    var expanded by remember { mutableStateOf(false) }
    if (models.isNotEmpty()) {
        Note("モデル")
        Box {
            OutlinedButton({ expanded = true }, Modifier.fillMaxWidth()) {
                Text(if (custom) "その他（ID を入力）" else value.ifEmpty { "選択してください" }, Modifier.weight(1f))
                Icon(Icons.Outlined.ArrowDropDown, null)
            }
            DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
                models.forEach { model ->
                    DropdownMenuItem(text = { Text(model) }, onClick = {
                        expanded = false
                        custom = false
                        change(model)
                    })
                }
                DropdownMenuItem(text = { Text("その他（ID を入力）") }, onClick = {
                    expanded = false
                    if (!custom) change("")
                    custom = true
                })
            }
        }
    }
    if (custom || models.isEmpty()) Field("モデル ID", value, change)
}
