package app.yomu

import android.content.res.Configuration
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class ReaderTest {
    @Test fun pairingIgnoresGroupingAndRejectsUnrelatedScans() {
        assertEquals("0123456789ABCDEF", pairingDigits("０１２３-4567 89ab\ncdef"))
        assertEquals("ABCD", pairingDigits("abCd"))
        assertNull(pairingDigits("0123456789ABCDEF0"))
        assertNull(pairingDigits("https://example.org"))
    }

    @Test fun transcriptSpeakerKeepsUtf16PositionsAndUsesAccentOnlyOnCurrentTurn() {
        val name = "Alex 🚢 Lee"
        val line = name + "　Next stop."
        fun render(text: String, active: Boolean) = buildAnnotatedString {
            append(text)
            styleSpeaker(text, active, Color.Red)
        }
        val cue = render(line, true)
        assertEquals(line, cue.text)
        val speaker = cue.spanStyles.single()
        assertEquals(0, speaker.start)
        assertEquals(name.length, speaker.end)
        assertEquals(FontWeight.Bold, speaker.item.fontWeight)
        assertEquals(Color.Red, speaker.item.color)
        assertEquals(Color.Unspecified, render(line, false).spanStyles.single().item.color)
        for (text in listOf("No speaker.", "　本文", "Alex　", "a".repeat(76) + "　Text")) {
            assertTrue(render(text, true).spanStyles.isEmpty())
        }
    }

    @Test fun chapterBoundariesFollowThePlayedSecond() {
        val chapters = listOf(Chapter(15, "入港"), Chapter(120, "出航"), Chapter(3744, "到着"))
        assertEquals(-1, chapters.chapterAt(14))
        assertEquals(0, chapters.chapterAt(15))
        assertEquals(1, chapters.chapterAt(3743))
        assertEquals(2, chapters.chapterAt(3744))
        assertTrue(NoteLink(0, 4, 0).fits("0:00"))
        assertFalse(NoteLink(0, 5, 0).fits("0:00"))
    }

    @Test fun suggestionsSendOnlyTheTappedTextAndNeverConsumeTheDraft() {
        val current = Reading(context = "agent", agentDraft = "未送信", draft = "記事の質問", webSearch = false)
        val sent = current.withChatDraft("未読の記事を探して")
        val request = sent.chatRequest("mock", emptyList(), null)
        assertEquals("未読の記事を探して", request.getValue("question").jsonPrimitive.content)
        assertFalse(request.getValue("web").jsonPrimitive.boolean)
        assertEquals(current.copy(thread = "t"), current.afterChat(sent, "t", fromDraft = false))
        assertEquals(current.copy(thread = "t"), current.afterChat(current, "t", fromDraft = false))
        assertEquals("", current.afterChat(current, "t", fromDraft = true).agentDraft)
        val other = current.copy(context = "article")
        assertEquals(other, other.afterChat(sent, "t", fromDraft = false))
    }

    @Test fun webSearchDefaultsOnAndKeepsTheChoiceForBothChatRequests() {
        val agent = Reading(context = "agent", agentDraft = "未読の記事を探して")
        val request = agent.chatRequest("mock", emptyList(), null)
        assertEquals(setOf("question", "provider", "web"), request.keys)
        assertTrue(request.getValue("web").jsonPrimitive.boolean)
        val saved = wire.encodeToString(Reading.serializer(), agent.copy(webSearch = false))
        val restored = wire.decodeFromString<Reading>(saved)
        assertFalse(restored.chatRequest("mock", emptyList(), null).getValue("web").jsonPrimitive.boolean)
        val article = restored.copy(context = "article", draft = "要約して")
        assertFalse(article.chatRequest("mock", listOf("a"), null).getValue("web").jsonPrimitive.boolean)
        assertEquals("未読の記事を探して", restored.chatDraft())
    }

    @Test fun searchResultsUseOnlyServerIdsAndNeverTurnReviewsIntoArticleLinks() {
        val found = wire.decodeFromString<AgentTurn>("""{"state":"answer","details":["同じ見出し","同じ見出し"],"items":["a","b"]}""")
        val loaded = wire.decodeFromString<AgentTurn>(wire.encodeToString(AgentTurn.serializer(), found))
        assertEquals(listOf("a", "b"), loaded.results)
        assertTrue(loaded.copy(state = "review").results.isEmpty())
        assertTrue(loaded.copy(state = "applied").results.isEmpty())
        assertTrue(loaded.copy(items = emptyList()).results.isEmpty())
    }

    @Test fun agentDraftIsSeparateFromArticleQuestionsAcrossRestart() {
        val reading = Reading(context = "agent", draft = "記事の質問").withChatDraft("未読を探して")
        val loaded = wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), reading))
        assertEquals("未読を探して", loaded.chatDraft())
        assertEquals("記事の質問", loaded.chatDraft("article"))
        assertEquals("記事の質問", loaded.withChatDraft("").draft)
    }

    @Test fun swipeRequiresDistanceOrDeliberateFlickInTheSameDirection() {
        assertEquals(HeadlineAction.Read, headlineAction(88f, 0f))
        assertEquals(HeadlineAction.Save, headlineAction(-88f, 0f))
        assertEquals(HeadlineAction.Read, headlineAction(50f, 950f))
        assertEquals(HeadlineAction.Save, headlineAction(-50f, -950f))
        assertNull(headlineAction(50f, -950f))
        assertNull(headlineAction(-45f, -1500f))
        assertNull(headlineAction(70f, 100f))
        assertNull(headlineAction(0f, 0f))
    }

    @Test fun shareUsesOnlyThePublicLink() {
        val url = "https://example.test/story"
        val audio = "https://example.test/episode.mp3"
        assertEquals(url, shareLink(url, audio))
        assertEquals(audio, shareLink("", audio))
        assertNull(shareLink("", "$audio?expires=123"))
        assertNull(shareLink("$url?token=private", null))
        assertNull(shareLink("file:///text", null))
        assertNull(shareLink("https://user@example.test/story", null))
    }

    @Test fun annotationDraftKeepsSeparatorsAndPosition() {
        val state = Reading(page = "annotation", tagDraft = "旅, ", detail = true, paragraph = 7, offset = 12)
        assertEquals(state, wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), state)))
    }

    @Test fun episodePaneAndTranscriptPositionSurviveReopening() {
        val state = Reading(episodePane = EpisodePane.Notes, detail = true, paragraph = 35, offset = 3)
        assertEquals(state, wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), state)))
        assertEquals("59:59", playbackTime(3599))
        assertEquals("1:00:07", playbackTime(3607))
    }

    @Test fun podcastCuesAndProgressStayAligned() {
        val episode = Episode("https://example.test/demo.mp3", starts = listOf(2,30,60))
        val a = item.copy(paragraphs=listOf("こんにちは","乗り場","出航"), episode=episode)
        assertEquals(-1,episode.at(1))
        assertEquals(1,episode.at(30))
        assertEquals(2,episode.at(61))
        val mark = a.cueAt(42)!!.highlight(a)!!.copy(seconds=42)
        assertEquals("乗り場",mark.quote)
        val edit = Op(target=a.id, field="played", value=JsonPrimitive(42), base=a.version)
        val data = Snapshot(articles=listOf(a,item.copy(id="text"))).overlay(listOf(edit))
        assertEquals(42,data.filtered(Reading(filter="podcasts")).single().played)
        assertEquals(a.position,data.articles.first().position)
        assertEquals(42,wire.decodeFromString<Highlight>(wire.encodeToString(Highlight.serializer(),mark)).seconds)
    }

    @Test fun savingDoesNotReuseAnIdleSocketOrReplayThePost() {
        MockWebServer().use { server ->
            repeat(3) { server.enqueue(MockResponse().setBody("{}")) }
            server.start()
            val api = Api(server.url("/").toString().removeSuffix("/"))
            api.request("/changes")
            repeat(2) { api.request("/later", json("url" to "https://example.org/boat")) }
            assertEquals(3, server.requestCount)
            repeat(3) { assertEquals(0, server.takeRequest().sequenceNumber) }
        }
    }

    @Test fun savedVideoAndNoteSurviveOfflineOverlay() {
        val item = item.copy(video = Video(listOf(91), "en", true))
        val edit = Op(target = item.id, base = item.version, field = "memo", value = wire.encodeToJsonElement(Memo.serializer(), Memo("test","通勤中に気になった","note",1L)))
        val pending = Snapshot(articles = listOf(item)).overlay(listOf(edit))
        val result = wire.decodeFromString<Article>(wire.encodeToString(Article.serializer(), pending.articles.first()))
        assertEquals("通勤中に気になった", result.memos.single().text)
        assertEquals("1:31", playbackTime(result.video!!.starts.first()))
        assertTrue(item.memos.isEmpty())
    }
    @Test fun inlineMediaKeepsTextAnchorsAndOriginalModeStaysOnThePublisher() {
        val text = item.copy(paragraphs = listOf("Before", "After"), inserts = listOf(
            ArticleInsert(0, "photo", "Port"),
            ArticleInsert(1, "photo", "Boat"),
            ArticleInsert(1, "transcript", "Tour", lines = listOf("0:05 Arrival")),
            ArticleInsert(2, "details", "Notes")
        ))
        val article = wire.decodeFromString<Article>(wire.encodeToString(Article.serializer(), text))
        val rows = ArticleRows(article, true)
        assertEquals(6, rows.size)
        assertEquals(2, rows.rowFor(0))
        assertEquals(5, rows.rowFor(1))
        assertEquals(2, rows.insertAt(4))
        assertNull(rows.paragraphAt(4))
        assertEquals(1, rows.paragraphAt(5))
        assertEquals(3, ArticleRows(article, false).rowFor(1))
        assertEquals(listOf("原文", "対訳", "日本語訳"), readingModes.values.toList())
        val origin = originalUrl("https://example.org/story")!!
        assertTrue(origin.allows("https://example.org/story#intro"))
        for (url in listOf("https://example.org.test/", "https://example.org:1234/",
            "https://user@example.org/", "http://example.org/", "intent:open", "file:///test", "javascript:alert(1)"))
            assertFalse(origin.allows(url))
    }

    @Test fun headingRanksFollowTheParagraphAcrossSync() {
        val article = item.copy(headings = mapOf("1" to 2, "2" to 3, "4" to 9))
        val copy = wire.decodeFromString<Article>(wire.encodeToString(Article.serializer(), article))
        assertEquals(listOf(null, 2, 3, null, null), (0..4).map(copy::heading))
        assertTrue(ReaderType.headingScale.zipWithNext().all { (a,b) -> a > b })
    }
    @Test fun syntaxOffsetsSurviveSyncAndUnicode() {
        val text = "広島 🚢 const"
        val start = text.indexOf("const")
        val spans = listOf(listOf(start, text.length, 0), listOf(-1, 9, 1), listOf(1, 30, 3), listOf(1, 2, 100), emptyList())
        val article = item.copy(paragraphs = listOf(text), codeBlocks = mapOf("0" to "ts"), syntax = mapOf("0" to spans))
        val saved = wire.decodeFromString<Article>(wire.encodeToString(Article.serializer(), article))
        val styled = buildAnnotatedString {
            append(saved.paragraphs.first())
            applySyntax(saved.syntax.getValue("0"), CodePalette.dark)
        }
        assertEquals(text, styled.text)
        val token = styled.spanStyles.single()
        assertEquals("const", text.substring(token.start, token.end))
        assertEquals(CodePalette.dark[0], token.item.color)
    }

    @Test fun conversationFitsTheAvailableSpaceAndNeverSpansAHinge() {
        assertNull(articleSidebarWidth(390.dp, 1f))
        assertNull(articleSidebarWidth(679.dp, 1f))
        assertEquals(320.dp, articleSidebarWidth(680.dp, 1f))
        assertEquals(320.dp, articleSidebarWidth(768.dp, 1f))
        assertNull(articleSidebarWidth(768.dp, 1.25f))
        assertEquals(420.dp, articleSidebarWidth(1440.dp, 1f))
        assertEquals(368.dp, articleSidebarWidth(768.dp, 1f, 384.dp, 400.dp))
        assertNull(articleSidebarWidth(768.dp, 1f, 301.dp, 321.dp))
        assertNull(articleSidebarWidth(768.dp, 1f, 455.dp, 475.dp))
    }

    @Test fun sharedDefaultOnlyAppliesToUnassignedTextUses() {
        val data = wire.decodeFromString<Settings>("""{"models":{"mock":["first","other"]}}""")
        assertEquals(listOf("first", "other"), data.models["mock"])
        val first = AiProfile("a", "日常", "mock", "first")
        val other = AiProfile("b", "個別", "mock", "other")
        val ai = AiConfig(profiles = listOf(first, other)).assign("default", first.id).assign("article", other.id)
        assertEquals(first, ai.forUse("rssTranslation"))
        assertEquals(other, ai.forUse("article"))
        assertEquals(first, ai.assign("article", null).forUse("article"))
        assertNull(ai.forUse("selection"))
        assertNull(ai.forUse("edition"))
    }

    @Test fun sharedProfilesAreIndependentOfDefaultsAndCacheKeysIncludeTheModel() {
        val fast = AiProfile("fast", "速さ", "mock", "small")
        val config = AiConfig(1, listOf(fast)).assign("article", fast.id).assign("translation", fast.id)
        val saved = wire.decodeFromString<AiConfig>(wire.encodeToJsonElement(config).toString())
        assertEquals(fast, saved.forUse("article"))
        assertNull(saved.assign("translation", null).forUse("translation"))
        assertNull(saved.cached(ReadingBrief("ready", "mock", model = "large")))
        assertNotNull(saved.cached(ReadingBrief("ready", "mock", model = "small")))
        assertTrue(wire.encodeToJsonElement(AiConfig()).jsonObject.containsKey("revision"))
    }

    @Test fun preparedRssUsesSyncedParagraphs() {
        val rss = ReadingBrief("ready", "mock", translation = listOf("一", "二"))
        val prepared = TranslatedText().prepared(rss)
        assertEquals(mapOf(0 to "一", 1 to "二"), prepared.lines)
        assertFalse(prepared.loading)
        for (status in listOf("running", "failed")) {
            assertEquals(prepared.lines, TranslatedText().prepared(rss.copy(status = status)).lines)
        }
        assertNull(prepared.copy(mode = '2').progressLabel(2))
        assertEquals("翻訳中  1 / 2", TranslatedText(mode = '2', lines = mapOf(0 to "一"), phase = TranslationPhase.Loading).progressLabel(2))
    }

    @Test fun chatNeverRendersTheInputPacketAsSources() {
        val refs = List(80) { Citation("article", 5, it, "本文") }
        val msg = Message("id", "thread", "mock", "user", "要点は？", refs, 1)
        assertTrue(msg.sources.isEmpty())
        assertTrue(msg.copy(role = "assistant", pending = true).sources.isEmpty())
        assertEquals(refs, msg.copy(role = "assistant", citations = refs + refs).sources)
        assertEquals("見出しと関数", answerText("**見出し**と`関数`").text)
    }

    @Test fun onlyAnAvailablePhysicalKeyboardShowsShortcuts() {
        val qwerty = Configuration.KEYBOARD_QWERTY
        val visible = Configuration.HARDKEYBOARDHIDDEN_NO
        assertTrue(keyboardAvailable(qwerty, visible))
        assertFalse(keyboardAvailable(qwerty, Configuration.HARDKEYBOARDHIDDEN_YES))
        assertFalse(keyboardAvailable(Configuration.KEYBOARD_NOKEYS, visible))
        assertFalse(keyboardAvailable(Configuration.KEYBOARD_12KEY, visible))
    }

    @Test fun foldStateSurvivesRestartAndUnavailableAssignmentsNeverReroute() {
        val selected = Reading(listHidden = true, paragraph = 7, firstId = "a", firstOffset = 25, draft = "質問")
        assertEquals(selected, wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), selected)))
        val profile = AiProfile("p", "精読", "claude", "sonnet")
        val settings = Settings(providers = listOf("mock"), ai = AiConfig(profiles = listOf(profile)).assign("default", "p"))
        assertNull(settings.profileFor("article"))
        assertNull(Settings(providers = listOf("mock")).profileFor("article"))
    }

    @Test fun progressOnlyAcceptsContinuousBatchesAndHandlesPollingWithoutNewLines() {
        val page = TranslationProgress("id", "running", 0, listOf("一", "二"), 2, 3)
        val text = TranslatedText(mode = '2').receive(page, 3)
        assertEquals(2, text.lines.size)
        assertTrue(text.loading)
        val unchanged = page.copy(start = 2, paragraphs = emptyList())
        assertEquals(text, text.receive(unchanged, 3))
        assertEquals(TranslationPhase.Paused, text.receive(unchanged.copy(status = "paused"), 3).phase)
        val end = text.receive(page.copy(status = "ready", start = 2, done = 3, paragraphs = listOf("三")), 3)
        assertFalse(end.loading)
        assertEquals("三", end.lines[2])
        assertTrue(runCatching { text.receive(page, 3) }.isFailure)
        assertTrue(runCatching { text.receive(unchanged.copy(status = "ready"), 3) }.isFailure)
        val single = TranslatedText(single = 2).receive(TranslationProgress("p", "ready", 2, listOf("三"), 1, 1), 3)
        assertEquals(mapOf(2 to "三"), single.lines)
        val saved = Reading(articleId = "a", revision = 4, translation = TranslationSession("mock","mock-long",'2',id = "id"))
        assertEquals(saved, wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), saved)))
    }

    @Test fun restoringTranslationRequiresTheSameAvailableModelAndReasoning() {
        val active = AiProfile("now", "Translation", "ollama-cloud", "example:cloud", "none")
        val saved = TranslationSession(active.provider, active.model, '2', reasoning = active.reasoning)
        val restored = wire.decodeFromString<TranslationSession>(wire.encodeToString(TranslationSession.serializer(), saved))
        assertTrue(restored.matches(active.copy(name = "Renamed")))
        assertFalse(restored.matches(null))
        assertFalse(restored.matches(active.copy(reasoning = "low")))
        assertFalse(restored.matches(active.copy(model = "other:cloud")))
        assertFalse(restored.matches(active.copy(provider = "plamo")))
        assertFalse(restored.copy(id = "old").matches(null))
    }

    @Test fun briefingRequiresTopicsAndGenerationFlagAndDecodesTopicLinks() {
        val base = """{"id":"i","title":"朝のブリーフィング","at":1000,"summary":"概要","items":[{"articleId":"a","revision":2,"title":"見出し"}],"generated":true}"""
        val full = base.dropLast(1) + ""","topics":[{"kind":"lead","title":"重要","summary":"要約","articleIds":["a"]}]}"""
        val issue = wire.decodeFromString<Issue>(full)
        assertEquals("朝のブリーフィング", issue.title)
        assertTrue(issue.generated)
        assertEquals(listOf("a"), issue.topics.single().articleIds)
        assertEquals(2, issue.topicItem("a")?.revision)
        assertEquals("見出し", issue.topicItem("a")?.title)
        assertNull(issue.topicItem("missing"))
        assertTrue(runCatching { wire.decodeFromString<Issue>(base) }.isFailure)
        assertTrue(runCatching { wire.decodeFromString<Issue>(full.replace(""","generated":true""", "")) }.isFailure)
        assertTrue(runCatching {
            wire.decodeFromString<Issue>("""{"id":"old","title":"旧","at":1,"summary":"旧","items":[]}""")
        }.isFailure)
        assertEquals(listOf("今日の重要ニュース", "関心のある話題", "続報", "新しい発見"),
            listOf("lead", "interest", "update", "discover").map(::topicKindLabel))
    }

    @Test fun staleStoredIssuesAreSkippedWithoutHidingOtherRows() {
        val old = """{"id":"old","title":"旧","at":1,"summary":"旧","items":[{"articleId":"a","revision":1,"title":"見出し"}]}"""
        val current = """{"id":"new","title":"朝のブリーフィング","at":2,"summary":"概要","items":[{"articleId":"a","revision":1,"title":"見出し"}],"topics":[{"kind":"discover","title":"発見","summary":"要約","articleIds":["a"]}],"generated":false}"""
        val issues = decodeStoredIssues(listOf(old, current, "{broken"))
        assertEquals(listOf("new"), issues.map { it.id })
        assertFalse(issues.single().generated)
    }

    @Test fun briefingSelectionPrefersLatestAndFormatsActualDate() {
        val older = Issue("older", "朝のブリーフィング", 10L, "概要", emptyList(), emptyList(), true)
        val newer = Issue("newer", "朝のブリーフィング", 20L, "概要", emptyList(), emptyList(), true)
        val issues = listOf(older, newer)
        assertEquals("newer", issues.briefingAt(null)?.id)
        assertEquals("newer", issues.briefingAt("missing")?.id)
        assertEquals("older", issues.briefingAt("older")?.id)
        val at = LocalDate.of(2027, 1, 3).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        assertTrue(briefingDate(at).startsWith("2027年1月3日"))
        assertEquals("日付不明", briefingDate(0))
    }

    @Test fun issueChatKeepsIssueContextThreadAndDraftReset() {
        val state = Reading(context = "issue", issueId = "issue0", thread = "t1", draft = "要点は？", webSearch = false)
        assertTrue(state.hasChatSource(emptyList()))
        val request = state.chatRequest("mock", emptyList(), null)
        assertEquals("issue0", request.getValue("issueId").jsonPrimitive.content)
        assertEquals("t1", request.getValue("thread").jsonPrimitive.content)
        val next = state.afterChat(state, "t2", fromDraft = true)
        assertEquals("issue", next.context)
        assertEquals("issue0", next.issueId)
        assertEquals("t2", next.thread)
        assertEquals("", next.draft)
    }

    private val item = Article(
        id = "a", sourceId = "s", source = "船", title = "冬ダイヤ", url = "https://example.test/ferry",
        published = 1L, paragraphs = listOf("午前７時です。", "次の港まで"), revision = 2,
        tags = listOf("旅"), read = true, saved = false, muted = false, level = "off", manual = "inherit",
        score = 30, reason = "評価履歴なし", version = 9L
    )
    private val source = Source("s", "船", "https://example.test", "船旅", false, true, "正常", false)
    private val snapshot = Snapshot(cursor = 6, articles = listOf(item), sources = listOf(source))

    @Test fun parallelReadingAndQuoteAttributionSurviveLocalPersistence() {
        val shared = item.copy(saved = true, reading = SavedReading(at = 2L, parallel = true),
            quotedPost = QuotedPost(1, "Port", "port", "456"))
        val restored = wire.decodeFromString<Article>(wire.encodeToString(Article.serializer(), shared))
        assertTrue(restored.prefersParallel())
        assertFalse(restored.copy(saved = false).prefersParallel())
        assertFalse(restored.copy(reading = SavedReading(at = 2L)).prefersParallel())
        assertFalse(restored.copy(paragraphs = emptyList()).prefersParallel())
        assertEquals("https://x.com/i/status/456", restored.quotedPost?.url().toString())
        val key = "did:plc:abcdefghijklmnopqrstuvwx/post/abc"
        assertEquals("https://bsky.app/profile/$key", restored.quotedPost?.copy(id = key)?.url().toString())
        assertNull(restored.quotedPost?.copy(id = "//example.test")?.url())
    }

    @Test fun savingSharedUrlTargetsTheReturnedIdWithoutAdvancingSync() {
        val form = Reading(page = "subscribe", filter = "archive", query = "別の記事",
            articleId = item.id, firstOffset = 42, sharedLink = "https://example.test/short", share = "https://example.test/short", saveDraft = "週末に読む")
        val saved = item.copy(id = "new", saved = true, memos = listOf(Memo("new", form.saveDraft, "saved", 10L)))
        val confirmed = snapshot.merged(snapshot.articleDelta(saved))
        val next = requireNotNull(form.afterUrlSave(form, saved.id))
        assertEquals("later", next.filter)
        assertEquals(saved.id, next.firstId)
        assertEquals(0, next.firstOffset)
        assertEquals("", next.query)
        assertEquals("", next.share)
        assertNull(next.sharedLink)
        assertEquals("", next.saveDraft)
        assertEquals(saved, confirmed.filtered(next).single())
        assertEquals(snapshot.cursor, confirmed.cursor)
        assertEquals(snapshot.sources, confirmed.sources)
        assertEquals(confirmed, confirmed.merged(confirmed.articleDelta(saved)))

        val position = Position(saved.revision, 1, 12)
        val queued = Op(target = saved.id, field = "position", value = wire.encodeToJsonElement(position), base = saved.version)
        assertEquals(position, confirmed.overlay(listOf(queued)).filtered(next).single().position)
        assertNull(confirmed.filtered(next).single().position)
    }

    @Test fun slowSaveDoesNotOpenOverANewerShareOrDismissedForm() {
        val form = Reading(page = "subscribe", share = item.url)
        assertNull(form.copy(share = "https://example.test/other").afterUrlSave(form, item.id))
        assertNull(form.copy(page = "library").afterUrlSave(form, item.id))
        assertNull(form.copy(addFeed = true).afterUrlSave(form, item.id))
        assertNull(form.copy(saveDraft = "別のメモ").afterUrlSave(form, item.id))
    }

    @Test fun translatedSelectionKeepsTheExactRangeAcrossFoldsAndOfflineReplay() {
        val line = "🌊港と港"
        val selection = Passage(1, 5, 4, line)
        val restored = wire.decodeFromString<Reading>(wire.encodeToString(Reading.serializer(), Reading(selection = selection)))
        val selected = requireNotNull(restored.selection)
        assertEquals("港", selected.quote(item))
        val request = restored.copy(context = "article", draft = "これは何？").chatRequest("mock", listOf(item.id), item)
        assertEquals("港", request.getValue("selection").jsonPrimitive.content)
        assertTrue(request.getValue("translated").jsonPrimitive.boolean)
        assertEquals("1", request.getValue("paragraph").jsonPrimitive.content)
        assertEquals("2", request.getValue("revision").jsonPrimitive.content)
        val mark = requireNotNull(selected.highlight(item))
        assertEquals(4, mark.start)
        assertTrue(mark.matches(2, 1, line, true))
        assertFalse(mark.matches(2, 1, line, false))
        assertFalse(mark.matches(2, 1, line + "。", true))
        assertFalse(mark.matches(3, 1, line, true))
        assertFalse(mark.matches(2, 0, line, true))
        val op = Op(target = item.id, field = "annotation", value = wire.encodeToJsonElement(mark), base = 9)
        val saved = snapshot.overlay(listOf(op))
        assertEquals(mark, saved.articles.single().highlights.single())
        assertEquals(saved, saved.overlay(listOf(op)))
        assertTrue(saved.overlay(listOf(op.copy(value = JsonPrimitive(mark.id)))).articles.single().highlights.isEmpty())
    }

    @Test fun archiveHighlightsAndDuplicateViewsSurviveOfflineReplay() {
        val h = Highlight("id", 2, 0, 2, "７時", "時刻", listOf("便"))
        val base = snapshot.copy(articles = listOf(
            item.copy(saved = true, reading = SavedReading(1)),
            item.copy(id = "b", duplicateOf = item.id)
        ))
        val operations = listOf(
            Op(target = "a", field = "annotation", value = wire.encodeToJsonElement(h), base = 9),
            Op(target = "a", field = "archive", value = JsonPrimitive(true), base = 9)
        )
        val result = base.overlay(operations)
        assertEquals(result, result.overlay(operations))
        assertEquals(listOf(h), result.filtered(Reading(filter = "archive")).single().highlights)
        assertEquals("b", result.filtered(Reading(filter = "duplicates")).single().id)
        assertEquals("a", result.filtered(Reading()).single().id)
        assertTrue(result.filtered(Reading(filter = "later")).isEmpty())
    }

    @Test fun mergeDeltaWithoutReplayingUnconfirmedEditsOrReloadingUnchangedLists() {
        val base = snapshot.copy(articles = List(1000) { item.copy(id = it.toString()) })
        val unchanged = base.merged(Snapshot(cursor = 7))
        assertSame(base.articles, unchanged.articles)
        val updated = unchanged.merged(Snapshot(cursor = 8,
            deleted = listOf(Deleted("articles", "5")),
            articles = listOf(item.copy(id = "9", version = 10), item.copy(id = "1001"))))
        assertSame(base.sources, updated.sources)
        assertSame(base.articles.first(), updated.articles.first())
        assertEquals(1000, updated.articles.size)
        assertEquals(10L, updated.articles.single { it.id == "9" }.version)
        assertFalse(updated.articles.any { it.id == "5" })
        val optimistic = updated.overlay(listOf(Op(target = "9", field = "saved", value = JsonPrimitive(true), base = 10)))
        assertTrue(optimistic.articles.single { it.id == "9" }.saved)
        assertFalse(updated.articles.single { it.id == "9" }.saved)
        assertEquals(snapshot, updated.merged(snapshot.copy(reset = true)))
        assertEquals(Snapshot(), updated.merged(Snapshot(reset = true)))
    }

    @Test fun normalizeAndFilterIncludingMuted() {
        assertEquals(listOf(item), snapshot.filtered(Reading(query = "午前7時")))
        assertEquals(listOf(item), snapshot.filtered(Reading(filter = "folder:船旅")))
        assertEquals(listOf(item), snapshot.filtered(Reading(filter = "tag:旅")))
        assertTrue(snapshot.filtered(Reading(filter = "unread")).isEmpty())
        val muted = snapshot.overlay(listOf(Op(target = "a", field = "muted", value = JsonPrimitive(true), base = 9)))
        assertTrue(muted.filtered(Reading()).single().muted)
        assertEquals(1, muted.filtered(Reading(filter = "muted")).size)
    }

    @Test fun retainedUnreadOnlyExtendsUnreadView() {
        val state = snapshot.copy(articles = listOf(
            item.copy(id = "old", title = "Old", read = true, published = 40),
            item.copy(id = "fresh", title = "Fresh", read = false, published = 30),
            item.copy(id = "kept", title = "Kept", read = true, published = 20),
            item.copy(id = "muted", title = "Muted", read = false, muted = true, published = 10)
        ))
        assertEquals(listOf("fresh"), state.filtered(Reading(filter = "unread")).map { it.id })
        assertEquals(listOf("fresh", "kept"), state.filtered(Reading(filter = "unread"), setOf("kept")).map { it.id })
        assertEquals(listOf("fresh"), state.filtered(Reading(filter = "unread", query = "fresh"), setOf("kept")).map { it.id })
        assertEquals(listOf("kept"), state.filtered(Reading(filter = "unread", query = "kept"), setOf("kept")).map { it.id })
        assertTrue(state.filtered(Reading(filter = "unread", query = "kept")).isEmpty())
        assertEquals(state.filtered(Reading()), state.filtered(Reading(), setOf("kept")))
        assertEquals(listOf("old", "fresh", "kept", "muted"), state.filtered(Reading()).map { it.id })
    }

    @Test fun preserveManualAndExplicitUnreadAfterCursorReset() {
        val pending = listOf(
            Op(target = "a", field = "read", value = JsonPrimitive(false), base = 9),
            Op(target = "a", field = "manual", value = JsonPrimitive("star"), base = 9),
            Op(target = "a", field = "saved", value = JsonPrimitive(true), base = 9),
            Op(target = "s", field = "folder", value = wire.encodeToJsonElement(listOf("移動後", "旅")), base = 0)
        )
        val projected = snapshot.copy(reset = true).overlay(pending)
        assertEquals(listOf("移動後", "旅"), projected.sources.single().folderNames)
        val clear = Op(target = "s", field = "folder", value = JsonArray(emptyList()), base = 0)
        assertTrue(projected.overlay(listOf(clear)).sources.single().folderNames.isEmpty())
        val result = projected.filtered(Reading(filter = "picks")).single()
        assertFalse(result.read)
        assertEquals("star", result.manual)
        assertTrue(result.saved)
        assertTrue(snapshot.articles.single().read)
        assertEquals(9L, result.version)
        assertEquals(projected, projected.overlay(pending))
    }

    @Test fun restorePinnedSelectionThreadAndDraft() {
        val state = Reading(page = "chat", query = "港", firstId = "a", articleId = item.id,
            revision = item.revision, paragraph = 1, offset = 1, selection = Passage(1, 3, 1),
            thread = "t", draft = "いつですか")
        val restored = wire.decodeFromString<Reading>(wire.encodeToString(state))
        assertEquals(state, restored)
        assertEquals("の港", restored.selection?.quote(item))
        assertNull(Passage(1, 2, 99).quote(item))
        assertNull(Passage(2, 0, 1).quote(item))
    }

    @Test fun acceptsSharesButNeverAppLinksAsCommands() {
        assertEquals("https://example.test/news", sharedUrl("見出し\nhttps://example.test/news。"))
        assertNull(sharedUrl("file:///private"))
        assertNull(sharedUrl("javascript:alert(1)"))
    }

    @Test fun serverOriginIsConstrainedToHttpsAndLocalDebug() {
        assertEquals("https://example.test", origin(" https://example.test/ ", false))
        assertEquals("http://127.0.0.1:4837", origin("http://127.0.0.1:4837", true))
        for (input in listOf("http://127.0.0.1", "http://example.test", "https://user:pw@example.test",
            "https://example.test/path", "https://example.test/?q=secret", "https://example.test/#a")) {
            assertTrue(input, runCatching { origin(input, false) }.isFailure)
        }
    }

    @Test fun bearerNeverFollowsRedirect() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(302).addHeader("Location", server.url("/other")))
            val api = Api(server.url("/").toString().trimEnd('/'), "fixture")
            assertThrows(RemoteError::class.java) { api.changes(1234L) }
            assertEquals(1, server.requestCount)
            val first = server.takeRequest()
            assertEquals("Bearer fixture", first.getHeader("Authorization"))
            assertEquals("/v1/changes?after=1234", first.path)
        }
    }

    @Test fun mergeOperationsKeepTheirOriginalIdsAndBases() {
        val op = Op(target = item.id, field = "read", value = JsonPrimitive(false), base = item.version)
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody(json("conflicts" to wire.encodeToJsonElement(listOf(op))).toString()))
            val api = Api(server.url("/").toString().trimEnd('/'), "fixture")
            assertEquals(listOf(op), api.upload(listOf(op)))
            val first = server.takeRequest()
            assertEquals("/v1/operations", first.path)
            assertEquals("POST", first.method)
            val body = wire.parseToJsonElement(first.body.readUtf8()).jsonObject
            assertEquals(wire.encodeToJsonElement(listOf(op)), body["operations"])
        }
    }
}
