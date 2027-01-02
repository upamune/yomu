package app.yomu

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.encodeToJsonElement
import java.util.UUID

private data class Task(val id: String, val title: String)
private val translationTasks = setOf("translation", "rssTranslation")
private val thinkingLabels = mapOf("none" to "オフ（none）", "low" to "低", "high" to "高", "max" to "最大")
private val decisionModels = listOf("clef-2:cloud" to "Clef 2", "clef:cloud" to "Clef")
private val rssTasks = listOf(
    Task("rssSummary", "要約"),
    Task("rssTranslation", "翻訳")
)
private val laterTasks = listOf(
    Task("selection", "記事の選別"),
    Task("laterSummary", "要約")
)
private val editionTasks = listOf(
    Task("edition", "朝のブリーフィング")
)
private val manualTasks = listOf(
    Task("translation", "記事の翻訳"),
    Task("article", "記事への質問"),
    Task("library", "ライブラリへの質問"),
)
private val defaultTasks = listOf(Task("default", "デフォルト"))
private val tasks = defaultTasks + manualTasks + rssTasks + laterTasks + editionTasks
private fun AiConfig.uses(id: String) = tasks.count { assignments[it.id] == id }

@Composable
internal fun AiSettings(m: ReaderModel) {
    val settings = m.data.settings
    var snapshot by rememberSaveable { mutableStateOf(wire.encodeToString(settings.ai)) }
    val editing = remember(snapshot) { wire.decodeFromString<AiConfig>(snapshot) }
    var usage by rememberSaveable { mutableStateOf<String?>(null) }
    val task = tasks.find { it.id == usage }
    var editor by rememberSaveable { mutableStateOf<String?>(null) }
    var vamp by rememberSaveable { mutableStateOf(false) }
    val draft = remember(editor) { editor?.let { wire.decodeFromString<AiProfile>(it) } }
    // The list tracks live sync. Freeze a revision only for a pending edit.
    val ai = if (task == null && draft == null) settings.ai else editing
    fun begin(profile: AiProfile) {
        snapshot = wire.encodeToString(ai)
        editor = wire.encodeToString(profile)
    }
    val back: () -> Unit = {
        when {
            vamp -> vamp = false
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
        }
    }
    val title = when {
        draft != null -> if (draft.id.isBlank()) "新しいプロファイル" else "プロファイルを編集"
        vamp -> "vamp（推論サーバー）"
        else -> when (task?.id) {
            "rssSummary" -> "RSS の要約"
            "rssTranslation" -> "RSS の翻訳"
            "laterSummary" -> "あとで読むの要約"
            else -> task?.title ?: "AI の設定"
        }
    }
    BackHandler(onBack = back)
    Column(Modifier.widthIn(max = 720.dp).fillMaxSize()) {
        Header(title, back)
        HorizontalDivider()
        key(task, draft != null, vamp) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Space.lg),
                verticalArrangement = Arrangement.spacedBy(if (draft == null) Space.xs else Space.md)) {
                if (draft != null) {
                    ProfileEditor(ai, task, draft, settings, m.busy == 0, save)
                } else if (vamp) {
                    VampSettings(settings, m)
                } else {
                    if (task == null) {
                        TaskList(m, openVamp = { vamp = true }) { snapshot = wire.encodeToString(ai); usage = it }
                        Section("プロファイル")
                    } else {
                        when (task.id) {
                            "selection" -> Note("Clef は最大 12 件の見出し・抜粋・関心スコア・既読状況を Ollama Cloud に送ります。")
                            "edition" -> Note("朝のブリーフィングの発行時に先頭の記事を送信します。")
                            "default" -> Note("記事の選別と朝のブリーフィングには適用されません。")
                        }
                        if (task.id == "default") ai.forUse(task.id)?.let { profile ->
                            LinkRow(Glyph.Pencil, "デフォルトを編集") { begin(profile) }
                        }
                        val reset = when (task.id) {
                            "default" -> "指定しない"
                            "selection" -> "サーバー内で選別"
                            "edition" -> "サーバーの設定"
                            else -> "デフォルト"
                        }
                        LinkRow(Glyph.SlidersHorizontal, reset, task.id !in ai.assignments) {
                            if (m.busy == 0) save(ai.assign(task.id, null))
                        }
                    }
                    ai.profiles.filter { p -> task == null || ((task.id == "selection") == decisionModels.any { it.first == p.model } && (p.provider != "plamo" || task.id in translationTasks)) }.forEach { profile ->
                        val active = task != null && ai.assignments[task.id] == profile.id
                        ListItem(headlineContent = { Text(profile.name) },
                            supportingContent = if (task == null) null else ({ Text(profile.description) }),
                            trailingContent = {
                                if (task == null) {
                                    if (ai.assignments["default"] == profile.id) DefaultLabel()
                                    else Icon(Glyph.ChevronRight, null, tint = colors.onSurfaceVariant)
                                }
                                else if (active) Icon(Glyph.Check, "選択中", tint = colors.primary)
                                else if (profile.provider !in settings.providers) Note("利用不可")
                            },
                            modifier = Modifier.clickable(enabled = m.busy == 0 && (task == null || profile.provider in settings.providers)) {
                                if (task == null) begin(profile)
                                else save(ai.assign(task.id, profile.id))
                            })
                    }
                    if (task?.id == "selection") {
                        if ("ollama-cloud" in settings.providers) {
                            LinkRow(Glyph.Plus, "Clef で選別する", count = "Ollama Cloud") {
                                begin(AiProfile("", "Clef 2", "", ""))
                            }
                        } else Note("サーバーで Ollama Cloud に接続すると Clef 2 を選べます。")
                    } else if (settings.providers.isEmpty()) {
                        Note("「AI の設定」で接続先を用意すると、プロファイルを作れます。")
                    } else {
                        LinkRow(Glyph.Plus, "新しいプロファイル") {
                            begin(AiProfile("", "", "", ""))
                        }
                        task?.let { ai.forUse(it.id) }?.let { current ->
                            LinkRow(Glyph.Copy, "現在の設定を複製して編集") {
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
private fun TaskList(m: ReaderModel, openVamp: () -> Unit, select: (String) -> Unit) {
    val s = m.data.settings
    TaskRows(defaultTasks, s, select)
    AutomationRow("vamp（推論サーバー）", s.vampBaseUrl?.takeIf { it.isNotBlank() } ?: "未接続") { openVamp() }
    if (s.providers.isEmpty()) {
        Note("上の項目から vamp に接続するか、サーバーで別の接続先を有効にしてください。")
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
    Section("朝のブリーフィング")
    TaskRows(editionTasks, s, select)
}

@Composable
private fun VampSettings(s: Settings, m: ReaderModel) {
    var url by rememberSaveable { mutableStateOf(s.vampBaseUrl.orEmpty()) }
    // The key is never persisted: it only lives in this composition.
    var apiKey by remember { mutableStateOf("") }
    var confirming by remember { mutableStateOf(false) }
    val connected = !s.vampBaseUrl.isNullOrBlank()
    val idle = m.busy == 0
    Section("接続")
    OutlinedTextField(
        value = url,
        onValueChange = { url = it },
        label = { Text("推論 URL") },
        placeholder = { Text("https://inference.example.com/v1") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        modifier = Modifier.fillMaxWidth()
    )
    OutlinedTextField(
        value = apiKey,
        onValueChange = { apiKey = it },
        label = { Text(if (connected) "新しい API キー" else "API キー") },
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth()
    )
    Note("公開 HTTPS の推論 URL を入力してください。API キーは Yomu ホストで暗号化して保存します。")
    Button(
        onClick = {
            val fields = json("baseUrl" to url.trim(), "apiKey" to apiKey)
            apiKey = ""
            m.vamp(fields) { url = m.data.settings.vampBaseUrl.orEmpty() }
        },
        enabled = idle && url.isNotBlank() && apiKey.isNotBlank(),
        modifier = Modifier.heightIn(min = 48.dp)
    ) { Text(if (connected) "再設定" else "接続してモデルを取得") }
    if (connected) {
        Section("接続状態")
        Note(s.vampBaseUrl.orEmpty())
        Note("モデル ${s.models["vamp"]?.size ?: 0} 件")
        Note("モデルを使うには、プロファイルを作成してモデルを選びます。")
        DestructiveAction("接続を解除", enabled = idle) { confirming = true }
        if (confirming) {
            Confirm("vamp の接続を解除しますか？", "保存済みの API キーも削除されます。", "解除する", { confirming = false }) {
                m.vamp(json("disconnect" to true)) { apiKey = ""; url = "" }
            }
        }
    }
}

@Composable
private fun AutomationRow(title: String, status: String, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = open).heightIn(min = ReaderSize.androidTouch),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(Glyph.SlidersHorizontal, null, Modifier.size(19.dp), tint = colors.primary)
        Column(Modifier.weight(1f).padding(horizontal = Space.sm)) {
            Text(title, color = colors.primary)
            Note(status)
        }
        Icon(Glyph.ChevronRight, null, tint = colors.onSurfaceVariant)
    }
}

@Composable
private fun DefaultLabel() {
    Surface(shape = MaterialTheme.shapes.small, color = colors.surfaceContainerHighest) {
        Text("デフォルト", Modifier.padding(horizontal = Space.sm, vertical = Space.tight),
            color = colors.onSurfaceVariant, fontSize = ReaderType.meta)
    }
}

@Composable
private fun TaskRows(group: List<Task>, settings: Settings, select: (String) -> Unit) {
    Column {
        group.forEachIndexed { index, task ->
            val profile = settings.ai.forUse(task.id)
            if (index > 0) HorizontalDivider()
            Row(Modifier.fillMaxWidth().clickable { select(task.id) }.heightIn(min = ReaderSize.androidTouch)
                .padding(vertical = Space.sm), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically) {
                Text(task.title, Modifier.weight(1.1f).padding(end = Space.sm), fontSize = ReaderType.summary)
                if (profile != null && profile.provider in settings.providers && task.id !in settings.ai.assignments) {
                    DefaultLabel()
                } else {
                    val name = when {
                        profile != null && profile.provider !in settings.providers -> "利用不可"
                        profile != null -> profile.name
                        task.id == "selection" -> "サーバー内"
                        task.id == "edition" -> "サーバーの設定"
                        task.id in setOf("rssSummary", "rssTranslation") -> providerLabel(settings.rss.provider).ifBlank { "オフ" }
                        task.id == "laterSummary" -> providerLabel(settings.later.provider).ifBlank { "オフ" }
                        else -> "未設定"
                    }
                    Text(name, Modifier.weight(1f), fontSize = ReaderType.summary, textAlign = TextAlign.End,
                        color = colors.onSurfaceVariant)
                }
            }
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
            Note("選別 · ${it.name}")
        }
        Note("RSS の新着から取得ごとに上位 3 件まで追加します。ピックアップの自動付与を停止すると手動のみになります。")
        Choices(listOf("0" to "手動", "80" to "80 点以上", "55" to "55 点以上"), minimum.toString()) {
            minimum = it.toInt()
        }
        if (s.providers.isNotEmpty() || provider.isNotEmpty()) {
            Section("要点・話題・質問例")
            Note("今後手動・自動で保存する記事の冒頭最大 8,000 文字を選んだ AI に送ります。利用料が発生する場合があります。")
            val assigned = s.ai.forUse("laterSummary")
            if (assigned != null) {
                Toggle("保存時に要約", provider.isNotEmpty()) { provider = if (it) assigned.provider else "" }
            } else {
                ProviderPicker(s.generalProviders, provider, optional = true) { provider = it }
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
    val decision = task?.id == "selection" || decisionModels.any { it.first == initial.model }
    val translationOnly = (task == null || task.id in translationTasks) &&
        ai.assignments.none { (use, id) -> id == initial.id && use !in translationTasks }
    val allowed = when {
        decision -> providers.filter { it == "ollama-cloud" }
        translationOnly -> providers
        else -> settings.generalProviders
    }
    ProviderPicker(allowed, provider) {
        if (provider != it) { provider = it; model = "" }
    }
    key(provider) {
        val available = provider in allowed
        val models = if (decision) decisionModels else settings.models[provider].orEmpty().map { it to it }
        var custom by rememberSaveable { mutableStateOf(model.isNotEmpty() && models.none { it.first == model }) }
        val other = "その他（ID を入力）"
        val options = if (decision || provider == "plamo") models else models + ("" to other)
        DropdownField("モデル", if (custom) other else models.find { it.first == model }?.second,
            options, available) { value ->
            if (!custom || value.isNotBlank()) model = value
            custom = value.isBlank()
        }
        if (available && custom) Field("モデル ID", model, { model = it })
    }
    val levels = if (provider == "ollama-cloud") settings.reasoningLevels[model].orEmpty() else emptyList()
    var reasoning by rememberSaveable(provider, model) {
        mutableStateOf(initial.reasoning?.takeIf { provider == initial.provider && model == initial.model && it in levels }
            ?: levels.firstOrNull())
    }
    if (levels.isNotEmpty()) {
        DropdownField("思考レベル", thinkingLabels[reasoning], levels.map { it to (thinkingLabels[it] ?: it) }, true) { reasoning = it }
    }
    if (uses > 1) Note("$uses 件の設定に反映されます")
    Button({
        val profile = AiProfile(initial.id.ifEmpty { UUID.randomUUID().toString() }, name.trim(), provider, model.trim(), reasoning?.takeIf { it in levels })
        val profiles = if (initial.id.isEmpty()) ai.profiles + profile else ai.profiles.map { if (it.id == profile.id) profile else it }
        val next = ai.copy(profiles = profiles)
        save(if (task == null) next else next.assign(task.id, profile.id))
    }, Modifier.fillMaxWidth(), enabled = idle && provider in allowed && name.isNotBlank() && model.isNotBlank()) {
        Text(if (task == null || initial.id.isNotEmpty()) "保存" else "作成して選択")
    }
    if (initial.id.isNotEmpty() && uses == 0) {
        DestructiveAction("プロファイルを削除", enabled = idle) { deleting = true }
        if (deleting) Confirm("プロファイルを削除", initial.name, "削除", { deleting = false }) {
            deleting = false
            save(ai.copy(profiles = ai.profiles - initial))
        }
    }
}

@Composable
internal fun ProviderPicker(providers: List<String>, value: String, optional: Boolean = false, change: (String) -> Unit) {
    val items = providers.map { it to providerLabel(it) }
    val choices = if (optional) listOf("" to "オフ") + items else items
    DropdownField("プロバイダー", choices.firstOrNull { it.first == value }?.second ?: value.ifBlank { null },
        choices, choices.isNotEmpty(), change)
}

@Composable
private fun DropdownField(title: String, selected: String?, items: List<Pair<String, String>>,
    enabled: Boolean, change: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Space.xs)) {
        Note(title)
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val width = maxWidth
            OutlinedButton({ expanded = true }, Modifier.fillMaxWidth().heightIn(min = 52.dp),
                enabled = enabled, shape = MaterialTheme.shapes.small,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.onSurface)) {
                Text(selected ?: "選択してください", Modifier.weight(1f))
                Spacer(Modifier.width(Space.xs))
                Icon(Glyph.ChevronDown, title, Modifier.padding(end = Space.xs))
            }
            DropdownMenu(expanded && enabled, onDismissRequest = { expanded = false }, modifier = Modifier.width(width)) {
                items.forEach { (id, label) ->
                    DropdownMenuItem(text = { Text(label) }, onClick = { expanded = false; change(id) })
                }
            }
        }
    }
}
