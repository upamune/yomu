package app.yomu

import android.app.Application
import android.net.Uri
import android.os.Build
import android.util.LruCache
import androidx.core.graphics.drawable.toBitmap
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.io.IOException
import java.util.UUID

internal class ReaderModel(app: Application) : AndroidViewModel(app) {
    val player = EpisodePlayer(app, viewModelScope, { target -> data.articles.find { it.id==target && it.episode!=null } }, { a, time -> capture(this,a,time) }) { id, seconds ->
        data.articles.find { it.id == id && it.episode != null && it.played != seconds }?.let {
            change(it, "played", JsonPrimitive(seconds))
        }
    }
    override fun onCleared() {
        player.release()
        super.onCleared()
    }
    private val vault = Vault(app)
    private val db = Storage(app)
    private val disk = Dispatchers.IO.limitedParallelism(1)
    private val remote = Mutex()
    val images = coil.ImageLoader.Builder(app).okHttpClient(
        okhttp3.OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build()
    ).diskCache(null).build()
    // A cold list can request the same feed icon for every visible row before Coil caches it.
    // One 64px bitmap per source, at most 2 MiB of decoded pixels. All access on the main thread.
    private val icons = LruCache<String, Deferred<ImageBitmap?>>(128)
    suspend fun sourceIcon(source: Source): ImageBitmap? {
        val request = image("source/${source.id}") ?: return null
        val key = "${source.id}:${source.icon}"
        val load = icons.get(key) ?: viewModelScope.async {
            val result = images.execute(request.newBuilder().size(64).allowHardware(false).build())
            result.drawable?.toBitmap(64,64)?.asImageBitmap()
        }.also { icons.put(key,it) }
        val bitmap = load.await()
        if (bitmap == null && icons.get(key) === load) icons.remove(key)
        return bitmap
    }
    fun image(path: String): coil.request.ImageRequest? {
        val session = login ?: return null
        return coil.request.ImageRequest.Builder(getApplication<Application>())
            .data("${session.origin}/v1/media/$path")
            .addHeader("Authorization", "Bearer ${session.token}")
            .diskCachePolicy(coil.request.CachePolicy.DISABLED)
            .build()
    }
    private var login by mutableStateOf<Login?>(null)
    val origin get() = login?.origin
    val deviceId get() = login?.deviceId
    var ready by mutableStateOf(false)
        private set
    var busy by mutableStateOf(0)
        private set
    var translation by mutableStateOf(TranslatedText())
        private set
    private var translationJob: Job? = null
    val foreground = MutableStateFlow(false)
    fun preferred(use: String) = data.settings.profileFor(use)?.provider
    fun chatProvider(context: String) = preferred(if (context == "article") "article" else "library")

    var showCommands by mutableStateOf(false)
    var jumping by mutableStateOf(false)
    private var jumpTimeout: Job? = null
    var showKeys by mutableStateOf(false)
    var searchRequested by mutableStateOf(false)
    var adjusting by mutableStateOf(false)
    var editingText = false
    var notice by mutableStateOf<String?>(null)
    var offline by mutableStateOf(false)
        private set
    var reading by mutableStateOf(Reading())
        private set
    var data by mutableStateOf(Snapshot())
        private set
    var conflicts by mutableStateOf<List<Op>>(emptyList())
        private set
    var pending by mutableStateOf(0)
        private set
    private var pinned by mutableStateOf<Article?>(null)
    var retainedUnread by mutableStateOf<Set<String>>(emptySet())
        private set
    private var shared: String? = null
    private var syncing = false
    private var dirty = false
    private var autoSave: Job? = null
    private var sendPosition: Job? = null
    var discovery by mutableStateOf<Discovery?>(null)
        private set
    var sample by mutableStateOf<Sample?>(null)
        private set
    var weeks by mutableStateOf<List<Week>>(emptyList())
        private set
    var devices by mutableStateOf<List<Device>>(emptyList())
        private set
    var secret by mutableStateOf<String?>(null)
    val articlesById by androidx.compose.runtime.derivedStateOf { data.articles.associateBy { it.id } }
    private val selected = androidx.compose.runtime.derivedStateOf { reading.articleId }
    private val selectedArticle = androidx.compose.runtime.derivedStateOf {
        val id = selected.value
        if (id == null) null else data.articles.find { it.id == id }
    }
    val article: Article? get() {
        val current = selectedArticle.value ?: return null
        if (current.revision == reading.revision) return current
        val old = pinned?.takeIf { it.id == current.id && it.revision == reading.revision } ?: return current
        return current.copy(revision = old.revision, paragraphs = old.paragraphs, codeBlocks = old.codeBlocks,
            video = old.video, quotedPost = old.quotedPost, episode = old.episode, inserts = old.inserts, headings = old.headings, syntax = old.syntax, title = old.title,
            published = old.published, image = old.image, url = old.url,
            rss = null, content = old.content,
            reading = current.reading.takeIf { it?.revision == old.revision })
    }

    init {
        viewModelScope.launch {
            try {
                login = withContext(disk) { vault.read() }
                if (login != null) {
                    reading = withContext(disk) { db.read() }
                    pinned = withContext(disk) { db.pinned() }
                    load()
                }
            } catch (e: Exception) {
                notice = "保存データを開けません。端末登録を確認してください。"
            }
            ready = true
            shared?.let { share(it) }
            sync()
        }
    }

    private suspend fun load() {
        val session = login ?: return
        val result = withContext(disk) {
            val queue = db.operations()
            Triple(db.snapshot().overlay(queue), queue.size, db.operations(true))
        }
        if (login != session) return
        if (ready && reading.translation?.matches(result.first.settings.profileFor("translation")) == false) {
            resetTranslation()
            update(reading.copy(translation = null))
        }
        data = result.first
        if (reading.filter == "unread") {
            retainedUnread = retainedUnread + result.first
                .filtered(reading.copy(filter = "unread", query = ""), emptySet())
                .filter { !it.read }.map { it.id }
        }
        player.receivePosition()
        pending = result.second
        conflicts = result.third
    }

    private fun resetTranslation() {
        translationJob?.cancel()
        translationJob = null
        translation = TranslatedText()
    }

    // Restore only after /changes has confirmed the active destination. A
    // pending start without a job ID must never be sent to a retired profile.
    private fun restoreTranslation() {
        if (translationJob != null) return
        val saved = reading.translation ?: return
        if (saved.matches(data.settings.profileFor("translation"))) {
            followTranslation(saved, restoring = true)
        } else {
            update(reading.copy(translation = null))
        }
    }

    fun pauseTranslation() {
        reading.translation?.takeIf { it.id != null }?.let { followTranslation(it, "pause") }
    }

    fun translate(mode: Char, resume: Boolean = false) {
        val a = article ?: return
        val single = if (mode != 't') null else if (resume) translation.single
            else reading.selection?.paragraph ?: reading.paragraph.coerceAtLeast(0)
        if (single != null && a.codeLanguage(single) != null) {
            notice = "コードは原文のまま表示します"
            return
        }
        if (reading.selection?.translation != null && !resume) update(reading.copy(selection = null))
        if (mode == '1' || (single != null && translation.single == single && !resume)) {
            resetTranslation()
            update(reading.copy(translation = null))
            return
        }
        if (a.paragraphs.isEmpty()) { notice = "翻訳する本文がありません"; return }
        val display = if (single == null) mode else '1'
        val cached = data.settings.ai.cached(a.rss)
        if (cached?.translation != null) {
            resetTranslation()
            update(reading.copy(translation = null))
            translation = TranslatedText(display, single).prepared(cached)
            return
        }
        val profile = data.settings.profileFor("translation")
        if (profile == null) {
            notice = "翻訳に使うプロファイルを選んでください"
            navigate("aiSettings")
            return
        }
        val current = reading.translation
        if (current != null && current.single == single && current.matches(profile)) {
            val shown = current.copy(mode = display)
            update(reading.copy(translation = shown))
            translation = translation.copy(mode = display)
            if (translationJob == null) followTranslation(shown)
            else if (resume) followTranslation(shown, if (translation.phase == TranslationPhase.Paused) "resume" else "retry")
            return
        }
        resetTranslation()
        val request = TranslationSession(profile.provider, profile.model, display, single, reasoning = profile.reasoning)
        update(reading.copy(translation = request))
        followTranslation(request)
    }

    // The host owns the job. The device only submits the intent and follows its
    // committed prefix while visible. Losing a response never restarts inference.
    private fun followTranslation(request: TranslationSession, command: String = "poll", restoring: Boolean = false) {
        val a = article ?: return
        val session = login ?: return
        if (reading.revision != a.revision || request.single?.let { it !in a.paragraphs.indices } == true) return
        translationJob?.cancel()
        translation = translation.copy(mode = request.mode, single = request.single, phase = TranslationPhase.Loading)
        translationJob = viewModelScope.launch {
            val api = Api(session.origin, session.token)
            var id = request.id
            var action = command
            var backoff = 1000L
            while (true) {
                if (id != null && action == "poll") foreground.first { it }
                ensureActive()
                if (session != login || reading.articleId != a.id || reading.revision != a.revision) return@launch
                val body = if (id == null) json("action" to "start", "provider" to request.provider,
                    "model" to request.model, "articleId" to a.id, "revision" to a.revision, "paragraph" to request.single)
                else json("action" to action, "id" to id, "after" to translation.lines.size)
                try {
                    val page = withContext(Dispatchers.IO) {
                        wire.decodeFromJsonElement<TranslationProgress>(api.request("/translation-jobs", body))
                    }
                    ensureActive()
                    require(id == null || id == page.id)
                    translation = translation.receive(page, a.paragraphs.size)
                    if (id == null) {
                        id = page.id
                        update(reading.copy(translation = reading.translation?.copy(id = id)))
                    }
                    if (!translation.loading) return@launch
                    action = "poll"
                    backoff = 1000L
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    ensureActive()
                    val transient = if (e is RemoteError) e.code in listOf(408, 429, 502, 503, 504) else e is java.io.IOException
                    if (!transient) {
                        if (e is RemoteError && e.code == 404) {
                            update(reading.copy(translation = null))
                            if (restoring && translation.lines.isEmpty()) {
                                translation = TranslatedText()
                                return@launch
                            }
                        }
                        if (e is RemoteError && (e.code == 403 || e.code == 409)) sync()
                        translation = translation.copy(phase = TranslationPhase.Failed)
                        notice = (e as? RemoteError)?.message ?: "翻訳の状態を確認できません"
                        return@launch
                    }
                    if (action == "retry") action = "poll"
                    translation = translation.copy(phase = TranslationPhase.Connecting)
                    delay(backoff)
                    backoff = (backoff * 2).coerceAtMost(8000)
                }
            }
        }
    }

    // Scrolling changes the reading position, never the scope of a question.
    fun askHere() {
        val a = article ?: return
        reading.selection?.let {
            val quote = it.quote(a)
            if (quote.isNullOrBlank() || quote.length > 8000) {
                notice = "引用する範囲を8,000文字以内で選択してください"
                return
            }
            update(reading.copy(thread = null))
        }
        chat("article")
    }

    fun jump(key: String): Boolean {
        jumping = false
        val target = jumps.entries.firstOrNull { it.value == key }?.key ?: return false
        select(target)
        return true
    }

    fun shortcut(key: Char, command: Boolean = false): Boolean {
        if (showingOriginal || login == null || editingText || adjusting || showKeys || showCommands) return false
        if (reading.page != "library" && reading.page != "menu") return false
        if (reading.page == "menu" && !command && !jumping && key.lowercaseChar() !in "gnql?") return false
        if (command) { jumping = false; showCommands = true; return true }
        if (jumping) return jump("G " + key.uppercase())
        val a = article
        when (key.lowercaseChar()) {
            'g' -> {
                jumping = true
                jumpTimeout?.cancel()
                jumpTimeout = viewModelScope.launch { delay(1400); jumping = false }
            }
            '1','2','3','t' -> translate(key.lowercaseChar())
            'b' -> if (a != null && reading.detail) navigate("memos")
            'h' -> if (a != null && reading.detail) highlight()
            'n' -> navigate("notes")
            'q' -> navigate("research")
            'a' -> askHere()
            '?' -> showKeys = true
            '/' -> {
                update(reading.copy(detail = false))
                searchRequested = true
            }
            'j', 'k' -> {
                val rows = data.filtered(reading, retainedUnread)
                val index = rows.indexOfFirst { it.id == a?.id }
                val next = if (key.lowercaseChar() == 'j') index + 1 else if (index < 0) rows.lastIndex else index - 1
                rows.getOrNull(next)?.let { open(it) }
            }
            'l' -> startSubscribe()
            'o' -> if (a != null && originalUrl(a.url) != null) {
                update(reading.copy(detail = true))
                showingOriginal = true
            }
            'e' -> if (a != null && reading.detail && reading.filter == "later" && a.saved) finishLater(a)
            's' -> if (a != null) change(a, "saved", JsonPrimitive(!a.saved))
            'm' -> if (a != null) change(a, "read", JsonPrimitive(!a.read))
            'f' -> if (a != null) change(a, "manual", JsonPrimitive(if (a.level == "star") "off" else "star"))
            'r' -> if (a != null) {
                update(reading.copy(detail = true))
                adjusting = true
            }
            else -> return false
        }
        return true
    }

    // Presentation state belongs to this revision, across pane and WebView changes.
    var showingOriginal by mutableStateOf(false)
    val expandedInserts = mutableStateMapOf<Int, Boolean>()
    var imageRetry by mutableStateOf(0)
        private set

    fun update(value: Reading) {
        val r = if (value.articleId != reading.articleId || value.revision != reading.revision) {
            showingOriginal = false
            expandedInserts.clear()
            resetTranslation()
            value.copy(translation = null)
        } else value
        val wasUnread = reading.filter == "unread"
        val isUnread = r.filter == "unread"
        if (isUnread && !wasUnread) {
            retainedUnread = data.filtered(r.copy(filter = "unread", query = ""), emptySet())
                .filter { !it.read }.map { it.id }.toSet()
        } else if (!isUnread && wasUnread) {
            retainedUnread = emptySet()
        }
        reading = r
        if (login == null) return
        autoSave?.cancel()
        autoSave = viewModelScope.launch {
            delay(80)
            withContext(disk) { db.write(r) }
        }
    }

    fun persist() {
        if (login == null) return
        val state = reading
        viewModelScope.launch(disk) { db.write(state) }
    }

    fun navigate(page: String) {
        secret = null
        if (page == "issues") {
            val current = reading.issueId?.takeIf { id -> data.issues.any { it.id == id } }
            update(reading.copy(page = page, issueId = current ?: data.issues.maxByOrNull { it.at }?.id))
            return
        }
        update(reading.copy(page = page))
        if (page == "devices") loadDevices()
        if (page == "sample") loadSample()
    }

    fun openToday() {
        val current = reading.issueId?.takeIf { id -> data.issues.any { it.id == id } }
        val keepChat = reading.context == "issue" && reading.thread != null && current != null
        val latest = data.issues.maxByOrNull { it.at }?.id
        update(reading.copy(page = "issues", issueId = if (keepChat) current else latest))
    }

    fun selectIssue(id: String) {
        if (id == reading.issueId) return
        val keepThread = if (reading.context == "issue") null else reading.thread
        update(reading.copy(issueId = id, thread = keepThread))
    }
    // Browsing is a choice in the open transcript, not a playback preference.
    var browsingTranscript by mutableStateOf(false)
    fun episodePane(pane: EpisodePane) {
        browsingTranscript = pane == EpisodePane.Summary
        update(reading.copy(episodePane = pane, page = "library", detail = true))
    }

    fun back() {
        val r = reading
        when (r.page) {
            "library" -> when {
                r.detail && r.episodePane != EpisodePane.Player && article?.episode != null -> episodePane(EpisodePane.Player)
                r.detail -> update(r.copy(detail = false, page = r.articleReturn, articleReturn = "library"))
                else -> select("all")
            }
            "chat", "annotation" -> navigate(r.returnTo)
            "devices", "sample", "delivery", "conflicts", "aiSettings" -> navigate("settings")
            "rssAI", "laterAI" -> navigate("aiSettings")
            else -> navigate("library")
        }
    }

    fun select(filter: String = "all", query: String = "") {
        update(reading.copy(page = "library", filter = filter, detail = false, query = query,
            firstId = null, firstOffset = 0))
    }

    fun share(text: String) {
        val url = sharedUrl(text) ?: return
        if (!ready) { shared = url; return }
        shared = null
        discovery = null
        update(reading.copy(page = "subscribe", saveDraft = "", share = url, sharedLink = url, addFeed = false, repairId = null, fromArticleId = null, render = false, folder = ""))
    }

    private fun runTask(foreground: Boolean = true, block: suspend () -> Unit) {
        viewModelScope.launch {
            if (foreground) busy++
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: RemoteError) {
                if (e.code == 401 && login != null) {
                    forget()
                    notice = "この端末の登録は失効しました"
                } else notice = e.message
            } catch (_: IOException) {
                offline = true
                notice = "接続できません。保存した記事と操作は端末に残ります。"
            } catch (e: Exception) {
                notice = if (e is IllegalArgumentException || e is IllegalStateException)
                    e.message?.takeIf { it.firstOrNull()?.code?.let { c -> c > 127 } == true }
                        ?: "入力とサーバーの応答を確認してください"
                else "処理できませんでした。設定を確認してください。"
            } finally {
                if (foreground) busy--
            }
        }
    }

    fun pair(server: String, code: String, name: String) = runTask {
        remote.withLock {
            if (login != null) return@withLock
            val result = withContext(Dispatchers.IO) { Api(origin(server)).pair(code, name.ifBlank { Build.MODEL }) }
            withContext(disk) {
                db.clear()
                vault.write(result)
            }
            login = result
            persist()
            sync()
        }
    }

    private suspend fun forget() {
        player.reset()
        login = null
        expandedSources = null
        savingSources.clear()
        resetTranslation()
        showCommands = false
        jumping = false
        showKeys = false
        adjusting = false
        searchRequested = false
        autoSave?.cancel()
        sendPosition?.cancel()
        reading = Reading()
        retainedUnread = emptySet()
        pending = 0
        pinned = null
        secret = null
        conflicts = emptyList()
        data = Snapshot()
        discovery = null
        devices = emptyList()
        sample = null
        weeks = emptyList()
        offline = false
        withContext(disk) {
            clearSession(vault::clear) {
                db.clear()
                icons.evictAll()
                images.memoryCache?.clear()
            }
        }
    }

    fun logout(then: () -> Unit = {}) = runTask {
        val session = login ?: return@runTask
        remote.withLock {
            try {
                withContext(Dispatchers.IO) { Api(session.origin, session.token).request("/logout", json()) }
            } catch (e: IOException) {
                notice = "端末データを消去しました。別の端末で登録を失効させてください。"
            }
            forget()
            then()
        }
    }

    private fun <T> call(refresh: Boolean = true, work: Api.() -> T, finished: () -> Unit = {}, then: suspend (T) -> Unit = {}) {
        val session = login ?: return
        runTask {
            try {
                remote.withLock {
                    if (session != login) return@withLock
                    val result = withContext(Dispatchers.IO) { Api(session.origin, session.token).work() }
                    if (session != login) return@withLock
                    offline = false
                    then(result)
                    if (refresh) sync()
                }
            } finally { finished() }
        }
    }

    fun sync() {
        val session = login ?: return
        if (syncing) { dirty = true; return }
        syncing = true
        runTask(foreground = false) {
            try {
                remote.withLock {
                    val api = Api(session.origin, session.token)
                    do {
                        if (login != session) return@withLock
                        dirty = false
                        val batch = withContext(disk) { db.operations(limit = BATCH_LIMIT) }
                        val cursor = data.cursor
                        val rejected = if (batch.isEmpty()) emptyList() else withContext(Dispatchers.IO) { api.upload(batch) }
                        api.changePages(cursor) { delta ->
                            if (login != session) throw CancellationException()
                            if (batch.isNotEmpty() || delta.reset || delta.cursor != data.cursor || delta.settings != data.settings) {
                                // Keep optimistic edits until all server changes are durable.
                                withContext(disk) { db.apply(delta, if (delta.more) emptyList() else batch, rejected) }
                                load()
                            }
                        }
                        offline = false
                    } while (dirty || pending > 0)
                    if (login == session) restoreTranslation()
                }
            } finally {
                syncing = false
            }
        }
    }

    private fun queue(op: Op) {
        val session = login ?: return
        data = data.overlay(listOf(op))
        pending++
        runTask(foreground = false) {
            withContext(disk) { db.enqueue(op) }
            if (session == login) sync()
        }
    }

    fun markRead(articles: List<Article>) {
        val batch = articles.map { Op(target = it.id, field = "read", value = JsonPrimitive(true), base = it.version) }
        queueBatch(batch)
    }

    fun memo(a: Article, text: String, kind: String = "note", editing: Memo? = null) {
        val trimmed = text.trim()
        if (trimmed.length !in 1..4000) { notice = "メモは1〜4,000文字で入力してください"; return }
        val memo = editing?.copy(text = trimmed) ?: Memo(UUID.randomUUID().toString(), trimmed, kind, System.currentTimeMillis())
        queueBatch(buildList {
            if (kind == "saved" && !a.saved) add(Op(target = a.id, field = "saved", value = JsonPrimitive(true), base = a.version))
            add(Op(target = a.id, field = "memo", value = wire.encodeToJsonElement(memo), base = a.version))
        })
        if (kind == "ai") navigate("memos")
    }

    private fun queueBatch(batch: List<Op>) {
        if (batch.isEmpty()) return
        data = data.overlay(batch)
        pending += batch.size
        runTask {
            withContext(disk) { db.enqueueAll(batch) }
            sync()
        }
    }

    fun exportClips(uri: android.net.Uri) {
        val articles=data.articles
        runTask {
            withContext(Dispatchers.IO) {
                val resolver=getApplication<Application>().contentResolver
                checkNotNull(resolver.openOutputStream(uri,"wt")).bufferedWriter().use { writer ->
                    writer.appendLine("# クリップ")
                    for (a in articles) {
                        val clips=a.highlights.filter {it.seconds!=null}.sortedBy {it.seconds}
                        if (clips.isEmpty()) continue
                        writer.appendLine().appendLine("## ${a.title}").appendLine(a.source).appendLine(a.url)
                        for (h in clips) {
                            writer.appendLine().appendLine("### ${playbackTime(checkNotNull(h.seconds))}")
                            h.quote.lineSequence().forEach {writer.appendLine("> $it")}
                            if (h.note.isNotBlank()) writer.appendLine().appendLine(h.note)
                            writer.appendLine(h.tags.joinToString(" ") {"#$it"})
                        }
                    }
                }
            }
            notice="クリップを書き出しました"
        }
    }

    fun change(a: Article, field: String, value: JsonElement) =
        queue(Op(target = a.id, field = field, value = value, base = a.version))

    fun source(s: Source, field: String, value: JsonElement) =
        queue(Op(target = s.id, field = field, value = value, base = 0))

    fun resolve(op: Op, keep: Boolean) = runTask {
        val version = data.articles.find { it.id == op.target }?.version ?: 0
        val replacement = if (keep) op.copy(id = UUID.randomUUID().toString(), base = version) else null
        withContext(disk) { db.resolve(op.id, replacement) }
        load()
        if (keep) sync()
    }

    fun open(a: Article, paragraph: Int? = null, citation: Boolean = false, exact: Boolean = false, openingShare: Boolean = false) {
        val revision = a.reading?.revision
        if (!citation && !exact && reading.page != "chat" && reading.filter == "archive" && revision != null && revision != a.revision) {
            cite(a.id,revision)
            return
        }
        val current = data.articles.find { it.id == a.id } ?: return
        val previous = a.position?.takeIf { it.revision == a.revision }
        val same = reading.articleId == a.id && reading.revision == a.revision && paragraph == null
        if (!exact || !same) browsingTranscript = citation || paragraph != null
        pinned = a
        viewModelScope.launch(disk) { db.pin(a) }
        update(reading.copy(page = "library", articleId = a.id, revision = a.revision, detail = true,
            episodePane = when {
                a.episode == null -> EpisodePane.Player
                citation || paragraph != null -> EpisodePane.Notes
                exact -> reading.episodePane
                else -> EpisodePane.Player
            },
            articleReturn = when {
                citation || reading.page == "chat" -> reading.page
                exact -> reading.articleReturn
                else -> "library"
            },
            paragraph = if (same) reading.paragraph else paragraph ?: previous?.paragraph ?: -1,
            offset = if (same) reading.offset else if (paragraph == null) previous?.offset ?: 0 else 0,
            selection = if (same) reading.selection else null,
            thread = if (same || reading.context != "article") reading.thread else null,
            compareId = if (same || citation) reading.compareId else reading.articleId?.takeIf { it != a.id }))
        if (!current.read) change(current, "read", JsonPrimitive(true))
        if ((!same || openingShare) && !citation && !exact && paragraph == null && a.prefersParallel() &&
            (data.settings.profileFor("translation") != null || data.settings.ai.cached(a.rss)?.translation != null)) {
            translate('2')
        }
    }

    val citationJumps = MutableSharedFlow<Int>(extraBufferCapacity = 1)

    fun cite(id: String, revision: Int, paragraph: Int = 0, keepChat: Boolean = false, mark: Highlight? = null) {
        val current = article
        if ((reading.page == "ask" || (reading.page == "memos" && mark?.translation == null && translation.mode != '3')) && current != null && current.id == id && current.revision == revision &&
            paragraph in current.paragraphs.indices) {
            if (!keepChat) back()
            if (current.episode != null) {
                browsingTranscript = true
                update(reading.copy(episodePane = EpisodePane.Notes, paragraph = paragraph, offset = 0))
                citationJumps.tryEmit(paragraph)
            } else citationJumps.tryEmit(paragraph)
            return
        }
        val cached = listOfNotNull(article, data.articles.find { it.id == id })
            .find { it.id == id && it.revision == revision }
        fun show(a: Article) {
            open(a, paragraph, true)
            if (mark != null) {
                val line = mark.translation
                if (line != null || translation.mode == '3') {
                    resetTranslation()
                    update(reading.copy(translation = null))
                    if (line != null) translation = TranslatedText(single = paragraph, lines = mapOf(paragraph to line))
                }
                citationJumps.tryEmit(paragraph)
            }
        }
        if (cached != null) show(cached)
        else call(refresh = false, work = { article(id, revision) }) { show(it) }
    }

    fun progress(a: Article, paragraph: Int, offset: Int) {
        if (a.id != reading.articleId || a.revision != reading.revision ||
            (reading.paragraph == paragraph && reading.offset == offset)) return
        update(reading.copy(paragraph = paragraph, offset = offset))
        sendPosition?.cancel()
        if (paragraph < 0) return
        sendPosition = viewModelScope.launch {
            delay(550)
            val current = data.articles.find { it.id == a.id } ?: return@launch
            change(current, "position", wire.encodeToJsonElement(Position(a.revision, paragraph, offset)))
        }
    }

    fun startSubscribe(s: Source? = null, feed: Boolean = false, article: Article? = null) {
        discovery = null
        update(reading.copy(page = "subscribe", saveDraft = "", sharedLink = null, share = article?.url ?: s?.url.orEmpty(), folder = s?.folder.orEmpty(),
            repairId = s?.id, addFeed = feed || s != null || article != null, fromArticleId = article?.id, render = s?.render == true))
        if (article != null) discover()
    }
    fun editUrl(url: String, render: Boolean) {
        discovery = null
        update(reading.copy(share = url, render = render))
    }
    fun findPodcast(query: String) {
        call(refresh = false, work = {
            wire.decodeFromJsonElement<Discovery>(request("/podcast-search", json("query" to query.trim())))
        }) { if (reading.page == "subscribe") discovery = it }
    }
    fun discover() {
        val r = reading
        call(refresh = false, work = {
            wire.decodeFromJsonElement<Discovery>(request("/discover", json("url" to r.share.trim(), "render" to r.render, "fromArticleId" to r.fromArticleId)))
        }) { if (reading.share == r.share && reading.render == r.render) discovery = it }
    }
    fun preview(examples: List<String>, result: (List<Link>) -> Unit) {
        val r = reading
        call(false, {
            val body = json("url" to r.share.trim(), "render" to r.render, "examples" to wire.encodeToJsonElement(examples))
            wire.decodeFromJsonElement<List<Link>>(request("/preview", body).getValue("links"))
        }) { if (r.share == reading.share && r.render == reading.render) result(it) }
    }
    suspend fun expandExcerpt(a: Article) {
        val session = login ?: return
        try {
            withContext(Dispatchers.IO) {
                Api(session.origin, session.token).raw("/article-refresh",
                    json("id" to a.id, "revision" to a.revision, "action" to "expand"))
            }
            if (login == session) sync()
        } catch (_: IOException) {
            // Keep the cached excerpt usable offline. The next open can retry.
        }
    }

    fun refreshArticle(a: Article, action: String) {
        call(work = {
            wire.decodeFromJsonElement<Article>(request("/article-refresh",
                json("id" to a.id, "revision" to a.revision, "action" to action)))
        }) { updated ->
            if (reading.articleId != a.id || reading.revision != a.revision) return@call
            if (updated.revision != a.revision) {
                open(updated, exact = true)
                notice = "本文を更新しました"
            } else if (action == "transcribe") {
                notice = "書き起こしを開始しました。閉じても続きます"
            } else if (action == "extract") {
                imageRetry++
                notice = "記事を再読み込みしました"
            } else {
                if (action == "generate") {
                    resetTranslation()
                    update(reading.copy(translation = null))
                }
                notice = if (action == "summary") "要約を作成中です。記事の先頭で確認できます" else "生成を開始しました"
            }
        }
    }

    var expandedSources by mutableStateOf<String?>(null)
    val savingSources = mutableStateMapOf<String, Boolean>()
    val savedUrls by androidx.compose.runtime.derivedStateOf {
        data.articles.asSequence().filter { it.saved }.map { it.url }.toHashSet()
    }

    fun saveSource(url: String) {
        if (login == null || url in savingSources || url in savedUrls) return
        savingSources[url] = true
        call(work = { request("/later", json("url" to url)) }, finished = { savingSources.remove(url) }) {
            notice = "あとで読むに追加しました"
        }
    }

    fun saveUrl() {
        val submitted = reading
        val url = submitted.share.trim()
        val note = submitted.saveDraft.trim()
        call(work = { wire.decodeFromJsonElement<Article>(request("/later", json("url" to url, "shared" to (url == submitted.sharedLink), "saveNote" to note.ifBlank { null }))) }) { saved ->
            withContext(disk) {
                db.apply(db.snapshot().articleDelta(saved), emptyList(), emptyList())
            }
            load()
            val next = reading.afterUrlSave(submitted, saved.id) ?: return@call
            val article = data.articles.firstOrNull { it.id == saved.id } ?: return@call
            discovery = null
            update(next)
            open(article, openingShare = submitted.sharedLink == url)
        }
    }

    fun finishLater(a: Article) {
        val rows = data.filtered(reading, retainedUnread)
        val index = rows.indexOfFirst { it.id == a.id }
        if (index < 0) return
        val next = rows.getOrNull(index + 1) ?: rows.firstOrNull { it.id != a.id }
        change(a, "archive", JsonPrimitive(true))
        if (next != null) open(next) else {
            update(reading.copy(articleId = null, revision = 0, detail = false))
            notice = "あとで読むをすべて読み終えました"
        }
    }

    fun subscribe(url: String, examples: List<String>? = null) {
        val r = reading
        call(work = {
            wire.decodeFromJsonElement<Source>(request("/subscribe", json("url" to url, "folder" to r.folder.trim(),
                "sourceId" to r.repairId, "fromArticleId" to r.fromArticleId, "render" to (r.render && examples != null),
                "examples" to examples?.let { wire.encodeToJsonElement(it) })))
        }) {
            discovery = null
            update(reading.copy(share = "", sharedLink = null, saveDraft = "", repairId = null, fromArticleId = null))
            select("source:${it.id}")
            if (r.fromArticleId != null && reading.articleId == r.fromArticleId) update(reading.copy(detail = true))
            notice = "購読を登録しました"
        }
    }
    fun post(path: String, fields: JsonObject = json(), success: String = "更新しました") =
        call(work = { request(path, fields) }) { notice = success }

    fun settings(fields: JsonObject, onSaved: () -> Unit = {}) = call(work = { request("/settings", fields, "PUT") }) {
        val settings = wire.decodeFromJsonElement<Settings>(it)
        // A settings-only update need not advance the article cursor.
        withContext(disk) { db.saveSettings(settings) }
        if (data.settings.ai.forUse("translation") != settings.ai.forUse("translation")) {
            resetTranslation()
            update(reading.copy(translation = null))
        }
        data = data.copy(settings = settings)
        notice = "設定を保存しました"
        onSaved()
    }
    fun vamp(fields: JsonObject, onSaved: () -> Unit = {}) = call(work = { request("/vamp", fields, "PUT") }) {
        val settings = wire.decodeFromJsonElement<Settings>(it)
        withContext(disk) { db.saveSettings(settings) }
        data = data.copy(settings = settings)
        onSaved()
    }
    fun chat(context: String) {
        val r = reading
        val goBack = if (context == "article" && r.page in setOf("annotation", "notes", "memos")) "library" else if (r.page == "chat" || r.page == "ask") r.returnTo else r.page
        update(r.copy(page = if (goBack == "library" && context == "article") "ask" else "chat", context = context, returnTo = goBack,
            thread = r.thread.takeIf { r.context == context }))
    }
    fun highlight(quick: Boolean = false) {
        val a = article ?: return
        if (quick && reading.selection == null) return
        val i = reading.paragraph.coerceAtLeast(0)
        val line = translation.lines[i].takeIf { translation.mode == '3' && a.codeLanguage(i) == null }
        val selected = reading.selection ?: Passage(i, 0, (line ?: a.paragraphs.getOrNull(i) ?: return).length, line)
        val mark = selected.highlight(a) ?: return
        if (mark.quote.length > 8000) { notice = "8,000文字以内で選択してください"; return }
        if ((mark.translation?.length ?: 0) > 65536) { notice = "訳文の段落が長すぎます"; return }
        if (quick) {
            val exists = a.highlights.any {
                it.paragraph == mark.paragraph && it.revision == mark.revision && it.start == mark.start &&
                    it.quote == mark.quote && it.translation == mark.translation
            }
            if (!exists) change(a, "annotation", wire.encodeToJsonElement(mark))
            update(reading.copy(selection = null))
            notice = if (exists) "ハイライト済みです" else "ハイライトを追加しました"
            return
        }
        update(reading.copy(page = "annotation",annotation = mark,tagDraft = null,markTarget = a.id,returnTo = if (reading.page == "memos") "memos" else "library"))
    }

    fun saveMark(mark: Highlight, delete: Boolean = false) {
        val a = data.articles.find { it.id == reading.markTarget } ?: return
        change(a,"annotation",if (delete) JsonPrimitive(mark.id) else wire.encodeToJsonElement(mark))
        update(reading.copy(annotation = null, markTarget = null, page = reading.returnTo, selection = null))
    }

    fun findEvidence() {
        val q = reading.question
        call(false,{ wire.decodeFromJsonElement<List<Citation>>(request("/evidence",json("question" to q)).getValue("citations")) }) {
            if (reading.question == q) update(reading.copy(evidence = it))
        }
    }

    fun askLibrary(refs: List<Citation>, provider: String) {
        val r = reading
        val fields = json("provider" to provider, "question" to r.question, "web" to r.webSearch, "evidence" to wire.encodeToJsonElement(refs))
        call(work = { wire.decodeFromJsonElement<Message>(request("/chat",fields)) }) {
            if (reading.question == r.question) update(reading.copy(answer = it))
        }
    }

    var sending by mutableStateOf<Reading?>(null)
        private set

    fun decideAgent(id: String, accept: Boolean) = call(work = {
        request("/agent/decision", json("id" to id, "accept" to accept))
    })

    fun askFromBrief(a: Article, question: String) {
        if (sending != null || article?.id != a.id || article?.revision != a.revision) return
        update(reading.copy(thread = null, selection = null))
        chat("article")
        ask(listOf(a.id), question)
    }

    fun ask(ids: List<String>, suggestion: String? = null) {
        val r = if (suggestion == null) reading else reading.withChatDraft(suggestion)
        val a = article
        val question = r.chatDraft().trim()
        val provider = chatProvider(r.context) ?: return
        if (question.isEmpty() || question.length > chatLimit(r.context) || sending != null || !r.hasChatSource(ids)) return
        val agent = r.context == "agent"
        val fields = r.chatRequest(provider, ids, a)
        if (login == null) return
        sending = r
        call(work = { wire.decodeFromJsonElement<Message>(request(if (agent) "/agent" else "/chat", fields)) }, finished = { sending = null }) {
            val next = reading.afterChat(r, it.thread, fromDraft = suggestion == null)
            if (next !== reading) update(next)
        }
    }
    fun loadDevices() = call(false, { wire.decodeFromJsonElement<List<Device>>(request("/devices").getValue("devices")) }) { devices = it }
    fun issueCode(show: (String) -> Unit) = call(false, { request("/code", json()).getValue("code").jsonPrimitive.content }) { show(it) }
    fun revoke(id: String) = call(false, { request("/revoke", json("id" to id)) }) { loadDevices() }
    fun rss(issues: Boolean) {
        val query = reading.query
        call(false, { request("/rss", json("issues" to issues, "query" to query.takeUnless { issues })).getValue("path").jsonPrimitive.content }) {
            secret = "$origin$it"
        }
    }

    private fun loadSample() {
        sample = null
        call(false, { wire.decodeFromJsonElement<List<Week>>(request("/metrics").getValue("weeks")) }) { weeks = it }
        call(false, { wire.decodeFromJsonElement<Sample>(request("/sample")) }) { sample = it }
    }
    fun rate(id: String, wanted: Boolean) = call(work = { request("/rate", json("id" to id, "wanted" to wanted)) }) { loadSample() }

    fun importOpml(uri: Uri) = call(work = {
        val input = getApplication<Application>().contentResolver.openInputStream(uri) ?: error("ファイルが開けません")
        val xml = input.bufferedReader().use { reader ->
            val buffer = CharArray(4096)
            buildString {
                while (true) {
                    val n = reader.read(buffer)
                    if (n == -1) break
                    append(buffer, 0, n)
                    require(length <= 2_000_000) { "OPML が大きすぎます" }
                }
            }
        }
        request("/opml", json("xml" to xml))
    }) { notice = "OPML を取り込みました（成功 ${it["count"]} 件、失敗 ${it["failed"]} 件）" }

    fun exportOpml(uri: Uri) = call(false, {
        val resolver = getApplication<Application>().contentResolver
        val output = resolver.openOutputStream(uri, "wt") ?: error("保存先を開けません")
        output.use { stream ->
            stream.write(raw("/opml").encodeToByteArray())
        }
    }) { notice = "書き出しました" }
}

internal fun clearSession(credentials: () -> Unit, cache: () -> Unit) {
    try {
        credentials()
    } finally {
        cache()
    }
}
