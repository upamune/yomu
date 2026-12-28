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
private val tasks = listOf(
    Task("selection", "記事の選別", Icons.Outlined.FilterList),
    Task("rssSummary", "RSS の要約", Icons.Outlined.RssFeed),
    Task("rssTranslation", "RSS の翻訳", Icons.Outlined.Translate),
    Task("laterSummary", "あとで読むの要約", Icons.Outlined.BookmarkBorder),
    Task("edition", "定時便の要約", Icons.Outlined.Schedule),
    Task("translation", "記事の翻訳", Icons.Outlined.MenuBook),
    Task("article", "記事への質問", Icons.Outlined.ChatBubbleOutline),
    Task("library", "ライブラリへの質問", Icons.Outlined.LocalLibrary),
    Task("wiki", "Wiki の編集", Icons.Outlined.EditNote)
)
private fun AiConfig.uses(id: String) = tasks.filter { assignments[it.id] == id }.map { it.title }

@Composable
internal fun AiProfiles(m: ReaderModel) {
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
                    ProfileEditor(ai, task, draft, settings.providers, m.busy == 0, save)
                } else {
                    if (task == null) {
                        TaskList(ai, settings.providers) { snapshot = wire.encodeToString(ai); usage = it }
                        Section("プロファイル")
                    } else {
                        Note(when (task.id) {
                            "selection" -> {
                                val status = if (settings.enabled && settings.later.minimum > 0) "自動保存はオンです。"
                                    else "自動保存は停止中です。「あとで読む」で自動保存と関心の学習を有効にしてください。"
                                status + "標準ではサーバー内で選別します。Clef を選ぶと取得ごとに最大 12 件の見出し・抜粋・関心スコア・同じ話題の既読有無を Ollama Cloud に送ります。利用料が発生する場合があります。"
                            }
                            "edition" -> "選ぶと定時便の発行時に先頭の記事を送信して要約します。標準ではサーバーの設定に従います。"
                            "rssSummary", "rssTranslation" -> "「RSS の要約と翻訳」で有効にした配信元の新着記事に使います。"
                            "laterSummary" -> "「あとで読む」で要約を有効にすると、これから保存する記事に使います。"
                            else -> "この操作で最初に使うプロファイルを選びます。"
                        })
                        LinkRow(Icons.Outlined.Tune, "標準", ai.forUse(task.id) == null) {
                            if (m.busy == 0) save(ai.assign(task.id, null))
                        }
                    }
                    ai.profiles.filter { p -> task == null || (task.id == "selection") == decisionModels.any { it.first == p.model } }.forEach { profile ->
                        val active = task != null && ai.forUse(task.id) == profile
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
private fun TaskList(ai: AiConfig, providers: List<String>, select: (String) -> Unit) {
    listOf("自動処理", "読む・調べる").forEachIndexed { index, title ->
        Note(title)
        Column {
            (if (index == 0) tasks.take(5) else tasks.drop(5)).forEach { task ->
                val p = ai.forUse(task.id)
                Row(Modifier.fillMaxWidth().clickable { select(task.id) }.heightIn(min = 64.dp)
                    .padding(vertical = Space.sm), verticalAlignment = Alignment.CenterVertically) {
                    Icon(task.icon, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
                    Text(task.title, Modifier.weight(1.2f).padding(horizontal = Space.sm),
                        fontSize = ReaderType.summary, fontWeight = FontWeight.Medium)
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.End) {
                        Text(p?.name ?: "標準", fontSize = ReaderType.summary, textAlign = TextAlign.End)
                        if (p != null) Text(if (p.provider in providers) p.model else "利用不可",
                            color = colors.onSurfaceVariant, fontSize = ReaderType.meta, textAlign = TextAlign.End)
                    }
                }
                HorizontalDivider()
            }
        }
    }
}

@Composable
private fun ProfileEditor(ai: AiConfig, task: Task?, initial: AiProfile, providers: List<String>, idle: Boolean, save: (AiConfig) -> Unit) {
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
        Field("モデル ID", model, { model = it })
        Note(if (provider == "ollama-cloud") "CLI 接続では登録済みのテキスト専用モデルを、:cloud などの末尾を含めて指定します。"
            else "接続先で使えるモデル ID を入力してください。")
    }
    if (uses.isNotEmpty()) Note("変更先（${uses.size} 用途）　${uses.joinToString("、")}")
    Button({
        val profile = AiProfile(initial.id.ifEmpty { UUID.randomUUID().toString() }, name.trim(), provider, model.trim())
        val profiles = if (initial.id.isEmpty()) ai.profiles + profile else ai.profiles.map { if (it.id == profile.id) profile else it }
        val next = ai.copy(profiles = profiles)
        save(if (task == null) next else next.assign(task.id, profile.id))
    }, Modifier.fillMaxWidth(), enabled = idle && provider in providers && name.isNotBlank() && model.isNotBlank()) {
        Text(if (task == null) "保存" else "作成して選択")
    }
    if (initial.id.isNotEmpty() && uses.isEmpty()) {
        TextButton({ deleting = true }, enabled = idle) { Text("プロファイルを削除", color = colors.error) }
        if (deleting) Confirm("プロファイルを削除", initial.name, "削除", { deleting = false }) {
            deleting = false
            save(ai.copy(profiles = ai.profiles - initial))
        }
    }
}
