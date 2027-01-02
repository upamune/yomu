package app.yomu

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.text.Normalizer
import java.util.UUID

internal val wire = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }
internal fun json(vararg fields: Pair<String, Any?>) = buildJsonObject {
    fields.forEach { (k, v) ->
        when (v) {
            null -> Unit
            is Boolean -> put(k, v)
            is String -> put(k, v)
            is Number -> put(k, v)
            is JsonElement -> put(k, v)
            else -> error("Unsupported JSON field $k")
        }
    }
}

@Serializable data class Position(val revision: Int, val paragraph: Int, val offset: Int)
@Serializable data class ReadingBrief(
    val status: String, val provider: String, val summary: String? = null,
    val chapters: List<Chapter> = emptyList(), val guests: List<String> = emptyList(), val books: List<String> = emptyList(),
    val questions: List<String> = emptyList(), val topics: List<String> = emptyList(),
    val translation: List<String>? = null, val model: String? = null, val reasoning: String? = null
)
@Serializable data class Memo(val id: String, val text: String, val kind: String, val createdAt: Long)
@Serializable data class Highlight(
    val id: String, val revision: Int, val paragraph: Int, val start: Int, val quote: String,
    val note: String = "", val tags: List<String> = emptyList(), val translation: String? = null, val seconds: Int? = null, val createdAt: Long? = null
) {
    fun matches(revision: Int, index: Int, text: String, translated: Boolean) =
        this.revision == revision && paragraph == index &&
            translation == (if (translated) text else null) && text.startsWith(quote, start)
}
@Serializable data class SavedReading(val at: Long, val score: Int? = null, val brief: ReadingBrief? = null,
    val archivedAt: Long? = null, val revision: Int? = null, val parallel: Boolean = false)
@Serializable data class RssOptions(
    val provider: String = "", val feeds: List<String> = emptyList(), val folders: List<String> = emptyList()
)
@Serializable data class LaterOptions(val minimum: Int = 0, val provider: String = "")
@Serializable data class ArticleInsert(
    val before: Int, val kind: String, val label: String, val url: String? = null,
    val caption: String = "", val lines: List<String> = emptyList()
)
@Serializable data class NoteLink(val start: Int, val end: Int, val seconds: Int? = null) {
    fun fits(text: String) = start >= 0 && end > start && end <= text.length && (seconds == null || seconds >= 0)
}

internal fun List<Chapter>.chapterAt(second: Int) = indexOfLast { it.start <= second }

@Serializable data class Chapter(val start: Int, val title: String)
@Serializable data class Episode(
    val audio: String, val duration: Int? = null, val transcriptUrl: String? = null,
    val noteLinks: Map<String,List<NoteLink>> = emptyMap(),
    val chapters: List<Chapter> = emptyList(), val starts: List<Int>? = null,
    val generated: Boolean = false, val description: String? = null
) {
    fun at(second: Int): Int {
        val times = starts ?: return -1
        var low = 0
        var high = times.size
        while (low < high) {
            val mid = (low + high) / 2
            if (times[mid] <= second) low = mid + 1 else high = mid
        }
        return low - 1
    }
}
@Serializable data class Video(val starts: List<Int>, val language: String, val automatic: Boolean)
internal fun playbackTime(seconds: Int) = if (seconds >= 3600)
    "%d:%02d:%02d".format(java.util.Locale.ROOT, seconds / 3600, seconds / 60 % 60, seconds % 60)
else "%d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)

@Serializable data class QuotedPost(val paragraph: Int, val name: String, val handle: String, val id: String? = null) {
    fun url() = when {
        id == null -> null
        id.matches(Regex("[0-9]{1,20}")) -> originalUrl("https://x.com/i/status/$id")
        id.matches(Regex("did:(plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})/post/[A-Za-z0-9_-]{1,80}")) ->
            originalUrl("https://bsky.app/profile/$id")
        else -> null
    }
}

@Serializable data class Article(
    val id: String, val sourceId: String, val source: String, val title: String, val url: String,
    val image: String? = null, val published: Long, val paragraphs: List<String>, val revision: Int,
    val tags: List<String>, val read: Boolean, val saved: Boolean, val muted: Boolean,
    val level: String, val manual: String, val score: Int, val reason: String, val version: Long,
    val position: Position? = null, val storyId: String? = null, val reading: SavedReading? = null,
    val duplicateOf: String? = null, val content: String? = null, val highlights: List<Highlight> = emptyList(),
    val rss: ReadingBrief? = null, val codeBlocks: Map<String, String> = emptyMap(),
    val memos: List<Memo> = emptyList(), val video: Video? = null, val quotedPost: QuotedPost? = null,
    val episode: Episode? = null, val played: Int = 0, val speech: String? = null, val speechSeconds: Int? = null,
    val inserts: List<ArticleInsert> = emptyList(),
    val headings: Map<String, Int> = emptyMap(),
    val syntax: Map<String, List<List<Int>>> = emptyMap()
) {
    fun heading(index: Int) = headings[index.toString()]?.takeIf { it in 1..6 }
    fun codeLanguage(index: Int) = codeBlocks[index.toString()]
}
@Serializable data class Source(
    val id: String, val title: String, val url: String, val folder: String, val muted: Boolean,
    val blocked: Boolean, val status: String, val render: Boolean, val icon: String? = null,
    val extraFolders: List<String> = emptyList(), val single: Boolean = false
) {
    val folderNames get() = (listOf(folder) + extraFolders).filter { it.isNotBlank() }.distinct()
}
@Serializable data class Citation(val articleId: String, val revision: Int, val paragraph: Int, val quote: String)
@Serializable data class Proposal(
    val id: String, val kind: String, val title: String, val before: String, val after: String,
    val warnings: List<String>, val citations: List<Citation>
)
@Serializable data class AgentTurn(val state: String, val details: List<String>, val expires: Long? = null,
    val items: List<String> = emptyList()
) {
    val results get() = if (state == "answer") items else emptyList()
}
@Serializable data class WebResearch(val query: String? = null, val sources: List<Link>)
@Serializable data class Message(
    val id: String, val thread: String, val provider: String, val role: String, val text: String,
    val citations: List<Citation>, val at: Long, val pending: Boolean = false, val agent: AgentTurn? = null,
    val web: WebResearch? = null
)
@Serializable data class IssueItem(val articleId: String, val revision: Int, val title: String)
@Serializable data class IssueTopic(
    val kind: String, val title: String, val summary: String, val articleIds: List<String>
)
@Serializable data class Issue(
    val id: String, val title: String, val at: Long, val summary: String, val items: List<IssueItem>,
    val topics: List<IssueTopic>, val generated: Boolean
)

internal fun topicKindLabel(kind: String) = when (kind) {
    "lead" -> "今日の重要ニュース"
    "interest" -> "関心のある話題"
    "update" -> "続報"
    "discover" -> "新しい発見"
    else -> "話題"
}

internal fun Issue.topicItem(articleId: String) = items.firstOrNull { it.articleId == articleId }

internal fun decodeStoredIssues(rows: List<String>): List<Issue> =
    rows.mapNotNull { runCatching { wire.decodeFromString<Issue>(it) }.getOrNull() }

internal fun List<Issue>.briefingAt(issueId: String?): Issue? {
    val ordered = sortedByDescending { it.at }
    return ordered.find { it.id == issueId } ?: ordered.firstOrNull()
}
@Serializable data class Delivery(val id: String, val channel: String, val status: String, val at: Long, val title: String)
@Serializable data class Route(val enabled: Boolean = false, val mode: String = "edition", val filter: String = "picks")
@Serializable data class AiProfile(val id: String, val name: String, val provider: String, val model: String, val reasoning: String? = null) {
    val description get() = "${providerLabel(provider)} · $model"
}
@Serializable data class AiConfig(
    val revision: Int = 0, val profiles: List<AiProfile> = emptyList(), val assignments: Map<String, String> = emptyMap()
) {
    fun forUse(use: String): AiProfile? {
        val id = assignments[use] ?: when (use) {
            "selection", "edition" -> null
            else -> assignments["default"]
        }
        return profiles.find { it.id == id }
    }
    fun assign(use: String, id: String?) = copy(assignments = if (id == null) assignments - use else assignments + (use to id))
    fun cached(rss: ReadingBrief?): ReadingBrief? {
        val assigned = forUse("translation") ?: return rss
        return rss?.takeIf { it.provider == assigned.provider && it.model == assigned.model && it.reasoning == assigned.reasoning }
    }
}
internal val Settings.generalProviders get() = providers.filterNot { it == "plamo" }
internal fun Settings.profileFor(use: String) = ai.forUse(use)?.takeIf { it.provider in providers }

@Serializable data class Settings(
    val days: Int = 21, val enabled: Boolean = true, val searches: List<String> = emptyList(),
    val times: List<String> = listOf("07:30"), val weekdays: List<Int> = emptyList(), val zone: String = "Asia/Tokyo",
    val email: Route = Route(), val webhook: Route = Route(), val providers: List<String> = emptyList(),
    val later: LaterOptions = LaterOptions(), val rss: RssOptions = RssOptions(), val ai: AiConfig = AiConfig(),
    val models: Map<String, List<String>> = emptyMap(),
    val vampBaseUrl: String? = null,
    val reasoningLevels: Map<String, List<String>> = emptyMap()
)
@Serializable data class Deleted(val kind: String, val id: String)
@Serializable data class Snapshot(
    val cursor: Long = 0, val reset: Boolean = false, val deleted: List<Deleted> = emptyList(),
    val settings: Settings = Settings(), val articles: List<Article> = emptyList(), val sources: List<Source> = emptyList(),
    val proposals: List<Proposal> = emptyList(), val messages: List<Message> = emptyList(),
    val issues: List<Issue> = emptyList(), val deliveries: List<Delivery> = emptyList(),
    val more: Boolean = false
)

@Serializable data class Op(
    val id: String = UUID.randomUUID().toString(), val target: String, val field: String,
    val value: JsonElement, val base: Long
)
@Serializable data class Link(val title: String, val url: String, val headlines: List<String> = emptyList())
@Serializable data class Discovery(val feeds: List<Link>, val links: List<Link>)
@Serializable data class Device(val id: String, val name: String)
@Serializable data class Sample(val id: String, val title: String, val source: String)
@Serializable data class Week(val week: String, val count: Int, val precision: Double?, val miss: Double?, val lift: Double?)
@Serializable data class Login(val origin: String, val token: String, val deviceId: String)

@Serializable data class Passage(val paragraph: Int, val start: Int, val end: Int, val translation: String? = null) {
    fun quote(a: Article): String? {
        val original = a.paragraphs.getOrNull(paragraph) ?: return null
        val text = translation ?: original
        val lo = minOf(start, end)
        val hi = maxOf(start, end)
        return if (lo < 0 || hi > text.length || lo == hi) null else text.substring(lo, hi)
    }

    fun highlight(a: Article) = quote(a)?.takeIf { it.isNotBlank() }?.let {
        Highlight(UUID.randomUUID().toString(), a.revision, paragraph, minOf(start, end), it, translation = translation, seconds = a.episode?.starts?.getOrNull(paragraph))
    }
}

@Serializable data class TranslationSession(
    val provider: String, val model: String, val mode: Char, val single: Int? = null, val id: String? = null,
    val reasoning: String? = null
) {
    fun matches(profile: AiProfile?) = profile != null && provider == profile.provider &&
        model == profile.model && reasoning == profile.reasoning
}
@Serializable enum class EpisodePane { Player, Notes, Chapters, Summary }

@Serializable data class Reading(
    val translation: TranslationSession? = null,
    val memoDrafts: Map<String, String> = emptyMap(),
    val annotation: Highlight? = null, val tagDraft: String? = null, val markTarget: String? = null, val question: String = "",
    val evidence: List<Citation>? = null, val answer: Message? = null,
    val listHidden: Boolean = false, val episodePane: EpisodePane = EpisodePane.Player,
    val page: String = "library", val filter: String = "all", val query: String = "",
    val firstId: String? = null, val firstOffset: Int = 0, val articleId: String? = null,
    val revision: Int = 0, val paragraph: Int = -1, val offset: Int = 0, val selection: Passage? = null,
    val detail: Boolean = false, val thread: String? = null, val draft: String = "",
    val agentDraft: String = "", val webSearch: Boolean = true,
    val context: String = "article", val issueId: String? = null,
    val saveDraft: String = "", val share: String = "", val sharedLink: String? = null, val addFeed: Boolean = false, val fromArticleId: String? = null, val repairId: String? = null, val render: Boolean = false, val folder: String = "",
    val returnTo: String = "library", val articleReturn: String = "library", val compareId: String? = null, val images: Boolean = true
)

internal fun Article.prefersParallel() = saved && reading?.parallel == true && paragraphs.isNotEmpty()

internal fun Reading.afterUrlSave(submitted: Reading, savedId: String): Reading? {
    // A slow fetch must not replace a newer share or pull the reader back after dismissal.
    if (page != "subscribe" || addFeed || repairId != null || fromArticleId != null ||
        share != submitted.share || saveDraft != submitted.saveDraft) return null
    return copy(filter = "later", query = "", firstId = savedId, firstOffset = 0,
        share = "", sharedLink = null, saveDraft = "", folder = "", render = false)
}

internal fun Reading.chatDraft(scope: String = context) = if (scope == "agent") agentDraft else draft
internal fun Reading.withChatDraft(text: String, scope: String = context) =
    if (scope == "agent") copy(agentDraft = text) else copy(draft = text)

internal fun chatLimit(context: String) = if (context == "agent") 3000 else 6000

internal fun Reading.hasChatSource(ids: List<String>, scope: String = context) =
    scope == "agent" || ids.isNotEmpty() || (scope == "issue" && issueId != null)

internal fun Reading.afterChat(sent: Reading, threadId: String, fromDraft: Boolean): Reading {
    if (thread != sent.thread || context != sent.context || articleId != sent.articleId) return this
    val next = copy(thread = threadId)
    return if (fromDraft && chatDraft() == sent.chatDraft()) next.withChatDraft("") else next
}

internal fun Reading.chatRequest(provider: String, ids: List<String>, article: Article?) = buildJsonObject {
    put("provider", provider)
    put("question", chatDraft().trim())
    put("web", webSearch)
    thread?.let { put("thread", it) }
    if (context == "agent") return@buildJsonObject
    put("usage", if (context == "article") "article" else "library")
    put("articleIds", wire.encodeToJsonElement(ids))
    if (context == "article" && article != null) {
        put("revision", article.revision)
        selection?.let { passage ->
            put("paragraph", passage.paragraph)
            passage.quote(article)?.let { put("selection", it) }
            if (passage.translation != null) put("translated", true)
        }
    }
    if (context == "issue") issueId?.let { put("issueId", it) }
}

// A save confirms this article only. The next sync must still fetch its source and all other changes.
internal fun Snapshot.articleDelta(article: Article) =
    Snapshot(cursor = cursor, settings = settings, articles = listOf(article))

// Only confirmed server state is merged here. Queued edits are overlaid afterwards.
internal fun Snapshot.merged(delta: Snapshot): Snapshot {
    val removals = delta.deleted.groupBy { it.kind }
    fun <T> merge(kind: String, existing: List<T>, changed: List<T>, id: (T) -> String): List<T> {
        val removed = removals[kind].orEmpty()
        if (!delta.reset && changed.isEmpty() && removed.isEmpty()) return existing
        if (delta.reset) return changed.sortedBy(id)
        val replacements = changed.associateByTo(linkedMapOf(), id)
        val deleted = removed.mapTo(hashSetOf()) { it.id }
        return buildList {
            for (item in existing) {
                val key = id(item)
                val replacement = replacements.remove(key)
                if (replacement != null) add(replacement) else if (key !in deleted) add(item)
            }
            addAll(replacements.values)
        }
    }
    return Snapshot(
        cursor = delta.cursor, settings = delta.settings,
        articles = merge("articles", articles, delta.articles) { it.id },
        sources = merge("sources", sources, delta.sources) { it.id },
        issues = merge("issues", issues, delta.issues) { it.id },
        messages = merge("messages", messages, delta.messages) { it.id },
        proposals = merge("proposals", proposals, delta.proposals) { it.id },
        deliveries = merge("deliveries", deliveries, delta.deliveries) { it.id }
    )
}

internal fun normalize(text: String) = Normalizer.normalize(text, Normalizer.Form.NFKC).lowercase()

internal fun Snapshot.filtered(r: Reading, retainedUnread: Set<String> = emptySet()): List<Article> {
    val query = normalize(r.query.trim())
    val sources = sources.associateBy { it.id }
    val matches = articles.filter { a ->
        val source = sources[a.sourceId]
        val muted = a.muted || source?.muted == true
        val show = when (r.filter) {
            "all" -> a.duplicateOf == null
            "podcasts" -> a.episode != null && !muted
            "archive" -> a.reading?.archivedAt != null
            "duplicates" -> a.duplicateOf != null
            "unread" -> a.duplicateOf == null && !muted && (retainedUnread.contains(a.id) || !a.read)
            "later" -> a.saved
            "picks" -> a.duplicateOf == null && !muted && a.level in listOf("star", "highlight")
            "star" -> a.level == "star"
            "muted" -> muted
            else -> r.filter == "source:${a.sourceId}" || source?.folderNames?.any { r.filter == "folder:$it" } == true ||
                a.tags.any { r.filter == "tag:$it" }
        }
        show && (query.isEmpty() || (listOf(a.title, a.source) + a.memos.map { it.text } + a.tags + a.paragraphs).any { query in normalize(it) })
    }
    return if (r.filter == "picks") matches.sortedWith(compareByDescending<Article> { it.score }.thenByDescending { it.published })
    else if (r.filter == "archive") matches.sortedByDescending { it.reading?.archivedAt }
    else if (r.filter == "later") matches.sortedByDescending { it.reading?.at ?: it.published }
    else matches.sortedByDescending { it.published }
}

// Never mutate the confirmed snapshot. Reapply unacknowledged changes after a reset.
internal fun Snapshot.overlay(pending: List<Op>): Snapshot {
    if (pending.isEmpty()) return this
    val grouped = pending.groupBy { it.target }
    return copy(
        articles = articles.map { a -> grouped[a.id].orEmpty().fold(a) { row, op ->
            when (op.field) {
                "read" -> row.copy(read = op.value.jsonPrimitive.boolean)
                "memo" -> {
                    val memo = if (op.value is JsonObject) wire.decodeFromJsonElement<Memo>(op.value) else null
                    val id = memo?.id ?: op.value.jsonPrimitive.content
                    row.copy(memos = (listOfNotNull(memo) + row.memos.filterNot { it.id == id }).sortedByDescending { it.createdAt })
                }
                "saved" -> {
                    val saved = op.value.jsonPrimitive.boolean
                    row.copy(saved = saved, reading = if (saved) row.reading?.copy(archivedAt = null) else null)
                }
                "archive" -> row.copy(saved = false, read = true, reading = (row.reading ?: SavedReading(row.published))
                    .copy(archivedAt = row.reading?.at ?: row.published, revision = row.revision))
                "annotation" -> {
                    val mark = if (op.value is JsonObject) wire.decodeFromJsonElement<Highlight>(op.value) else null
                    val id = mark?.id ?: op.value.jsonPrimitive.content
                    row.copy(highlights = row.highlights.filterNot { it.id == id } + listOfNotNull(mark))
                }
                "muted" -> row.copy(muted = op.value.jsonPrimitive.boolean)
                "manual" -> op.value.jsonPrimitive.content.let { row.copy(manual = it, level = if (it == "inherit") a.level else it) }
                "tags" -> row.copy(tags = wire.decodeFromJsonElement(op.value))
                "played" -> row.copy(played = op.value.jsonPrimitive.int)
                "position" -> row.copy(position = wire.decodeFromJsonElement<Position>(op.value))
                else -> row
            }
        } },
        sources = sources.map { s -> grouped[s.id].orEmpty().fold(s) { row, op ->
            when (op.field) {
                "folder" -> wire.decodeFromJsonElement<List<String>>(op.value).let { names ->
                    row.copy(folder = names.firstOrNull().orEmpty(), extraFolders = names.drop(1))
                }
                "sourceMuted" -> row.copy(muted = op.value.jsonPrimitive.boolean)
                "blocked" -> row.copy(blocked = op.value.jsonPrimitive.boolean)
                else -> row
            }
        } }
    )
}

internal fun sharedUrl(input: String): String? =
    Regex("""https?://[^\s<>「」]+""", RegexOption.IGNORE_CASE).find(input)?.value?.trimEnd('。', '、', ')', '）')
