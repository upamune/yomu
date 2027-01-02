import Foundation
import Testing
import SwiftUI

@testable import ReaderKit

private func story(_ id: String, revision: Int = 1) -> Article {
    Article(
        id: id, sourceId: "port", source: "港の便り", title: "フェリー時刻表", url: "https://example.org/",
        published: 1000, paragraphs: ["朝の便は七時から出航します。", "第二便は十二時です。"],
        revision: revision, tags: ["旅"], read: false, saved: false, muted: false,
        level: "off", manual: "inherit", score: 30, reason: "評価履歴なし", version: revision)
}

@Test func cachedAnswersRefreshOnceWithoutRemovingOfflineState() throws {
    let cache = try Cache(path: ":memory:")
    let message = Message(agent: AgentTurn(state: "answer", details: ["見出し"], expires: nil),
                          id: "m", thread: "t", provider: "mock", role: "assistant", text: "1件", citations: [], at: 1000)
    var state = Snapshot(cursor: 12, articles: [story("port")], messages: [message])
    try cache.write(.state, state)
    let first = try cache.initialSnapshot()
    #expect(first.cursor == 0)
    #expect(first.articles.first?.id == "port")
    #expect(first.messages.first?.id == "m")
    state.messages[0].agent?.items = ["port"]
    try cache.write(.state, state)
    let synced = try cache.initialSnapshot()
    #expect(synced.cursor == 12)
    #expect(synced.messages.first?.agent?.items == ["port"])
}

@Test func preparedRssKeepsExplicitProviderAndParagraphs() {
    let rss = ReadingBrief(status: "ready", summary: "要約", topics: [], questions: [],
                           provider: "mock", translation: ["一", "二"])
    var prepared = ReadingText()
    prepared.usePrepared(rss)
    #expect(prepared.provider == "mock")
    #expect(prepared.lines == [0: "一", 1: "二"])
    #expect(prepared.next == nil)
    var manual = ReadingText(provider: "other")
    manual.usePrepared(rss)
    #expect(manual.lines.isEmpty)
}

@Test func originAndLinkBoundary() throws {
    for bad in [
        "http://example.org", "https://a@b.test", "https://example.org/a", "https://example.org?q=x",
        "javascript:alert(1)", "file:///etc",
    ] {
        #expect(throws: Problem.self) { try API.origin(bad) }
    }
    #expect(try API.origin("https://yomu.example.org").host == "yomu.example.org")
    #expect(try API.origin("http://127.0.0.1:4318").host == "127.0.0.1")
    #expect("javascript:alert(1)".link == nil)
    #expect("https://name:pass@example.org".link == nil)
}

@Test func deltaMergeReplayAndReset() {
    var state = Snapshot(articles: [story("a"), story("b")])
    let next = Snapshot(cursor: 3, deleted: [.init(kind: "articles", id: "a")], articles: [story("b", revision: 2)])
    state.merge(next)
    state.merge(next)
    #expect(state.articles.count == 1)
    #expect(state.articles[0].revision == 2)
    #expect(state.cursor == 3)
    let edits = [
        Change(target: "b", field: "read", value: .flag(false), base: 2),
        Change(target: "b", field: "manual", value: .text("star"), base: 2),
    ]
    state.merge(Snapshot(cursor: 9, reset: true, articles: [story("b", revision: 4)]))
    state.apply(edits)
    #expect(!state.articles[0].read)
    #expect(state.articles[0].level == "star")
    #expect(state.articles[0].revision == 4)
    state.merge(Snapshot(reset: true))
    #expect(state.articles.isEmpty)
}

@Test func sqliteRestartKeepsOperationIDsAndCursor() throws {
    let directory = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let path = directory.appending(path: "library.sqlite").path
    let changes = [
        Change(target: "a", field: "saved", value: .flag(true), base: 4),
        Change(target: "a", field: "tags", value: .tags(["旅", "新着"]), base: 4),
        Change(
            target: "a", field: "position", value: .position(.init(revision: 4, paragraph: 1, offset: 3)), base: 4),
    ]
    let conflict = Change(target: "a", field: "manual", value: .text("off"), base: 3)
    do {
        let cache = try Cache(path: path)
        try cache.commit(
            state: Snapshot(cursor: 88, articles: [story("a", revision: 4)]), pending: changes, conflicts: [conflict])
    }
    let cache = try Cache(path: path)
    var state = try cache.read(.state, fallback: Snapshot())
    let queue = try cache.read(.pending, fallback: [Change]())
    #expect(try cache.read(.conflicts, fallback: [Change]()).first?.id == conflict.id)
    #expect(queue.map(\.id) == changes.map(\.id))
    #expect(state.cursor == 88)
    state.apply(queue)
    #expect(state.articles[0].saved)
    #expect(state.articles[0].tags == ["旅", "新着"])
    #expect(state.articles[0].position?.paragraph == 1)
    try cache.clear()
    #expect(try cache.read(.state, fallback: Snapshot()).articles.isEmpty)
    #expect(try cache.read(.pending, fallback: [Change]()).isEmpty)
}

@Test func preservesHistoricalCitation() {
    let old = story("a", revision: 2)
    #expect(old.cite(1, quote: "十二時") == Citation(articleId: "a", revision: 2, paragraph: 1, quote: "十二時"))
    #expect(old.cite(-1) == nil)
    #expect(old.cite(999) == nil)
    #expect(old.cite(1, quote: "七時") == nil)
}

@Test func briefingTimeAcceptsOneValueOrPause() throws {
    #expect(try parseTime(" 07:30 ", zone: "Asia/Tokyo") == ["07:30"])
    #expect(try parseTime("", zone: "Asia/Tokyo") == [])
    #expect(throws: Problem.self) { try parseTime("07:30, 12:15", zone: "Asia/Tokyo") }
    #expect(throws: Problem.self) { try parseTime("25:00", zone: "Asia/Tokyo") }
    #expect(throws: Problem.self) { try parseTime("08:00", zone: "Yomu/Unknown") }
}

@Test func briefingTopicsRoundTripAndKindsHaveJapaneseLabels() throws {
    let issue = Issue(
        id: "briefing", title: "朝のブリーフィング", at: 1_000, summary: "朝の概要",
        topics: [
            .init(kind: "lead", title: "見出し", summary: "要約", articleIds: ["a", "b"]),
            .init(kind: "interest", title: "関心", summary: "要約", articleIds: ["c"]),
            .init(kind: "update", title: "続報", summary: "要約", articleIds: ["d"]),
            .init(kind: "discover", title: "発見", summary: "要約", articleIds: ["e"]),
        ],
        generated: false,
        items: [.init(articleId: "a", revision: 3, title: "代表記事")])
    let restored = try JSONDecoder().decode(Issue.self, from: JSONEncoder().encode(issue))
    #expect(restored.title == "朝のブリーフィング")
    #expect(restored.generated == false)
    #expect(restored.topics.map(\.label) == ["今日の重要ニュース", "関心のある話題", "続報", "新しい発見"])
    #expect(restored.topics.first?.articleIds == ["a", "b"])
    #expect(restored.items.first?.revision == 3)
}

@Test func staleCachedIssueDoesNotBreakArticlesOrSyncState() throws {
    let issue = Issue(
        id: "briefing", title: "朝のブリーフィング", at: 1_000, summary: "概要",
        topics: [.init(kind: "lead", title: "見出し", summary: "要約", articleIds: ["port"])],
        generated: true, items: [.init(articleId: "port", revision: 1, title: "フェリー時刻表")])
    var data = try JSONEncoder().encode(Snapshot(cursor: 12, articles: [story("port")], issues: [issue]))
    var object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    object["issues"] = [[
        "id": "legacy", "title": "定時便", "at": 1000, "summary": "古い形式",
        "items": [["articleId": "port", "revision": 1, "title": "フェリー時刻表"]],
    ]]
    data = try JSONSerialization.data(withJSONObject: object)
    let restored = try JSONDecoder().decode(Snapshot.self, from: data)
    #expect(restored.cursor == 12)
    #expect(restored.articles.map(\.id) == ["port"])
    #expect(restored.issues.isEmpty)
}

@Test func offlineBatchKeepsOrderAcrossArticlesAndSubscriptions() {
    let source = Source(
        id: "port", title: "港", url: "", folder: "", muted: false,
        blocked: false, status: "正常", render: false, icon: nil)
    let articles = (0..<1000).map { story(String($0)) }
    var state = Snapshot(articles: articles, sources: [source])
    var edits = articles.reversed().map { Change(target: $0.id, field: "read", value: .flag(true), base: 1) }
    edits.append(Change(target: "port", field: "folder", value: .tags(["船旅", "海"]), base: 0))
    edits.append(Change(target: "port", field: "sourceMuted", value: .flag(true), base: 0))
    edits.append(Change(target: "42", field: "read", value: .flag(false), base: 2))
    edits.append(Change(target: "missing", field: "read", value: .flag(false), base: 0))
    state.apply(edits)
    #expect(state.articles.filter { !$0.read }.map(\.id) == ["42"])
    #expect(state.sources.first?.muted == true)
    #expect(state.sources.first?.folderNames == ["船旅", "海"])
    state.apply([Change(target: "port", field: "folder", value: .tags([]), base: 0)])
    #expect(state.sources.first?.folderNames == [])
    state.apply([Change(target: "port", field: "sourceMuted", value: .flag(false), base: 0)])
    #expect(state.sources.first?.muted == false)
    state.merge(Snapshot(deleted: [.init(kind: "sources", id: "port")]))
    #expect(state.sources.isEmpty)
    #expect(state.articles.count == 1000)
}

@Test func translationKeepsUntranslatedParagraphsAndOriginalIndices() throws {
    var text = ReadingText(mode: "3")
    text.append(Translation(start: 0, paragraphs: ["港"], next: 1), single: false)
    #expect(text.original("harbor", at: 0) == "港")
    #expect(text.original("ship", at: 1) == "ship")
    text.append(Translation(start: 2, paragraphs: ["朝"], next: nil), single: true)
    #expect(text.next == 1)
    text.mode = "2"
    #expect(text.original("morning", at: 2) == "morning")
    #expect(text.secondLine(2) == "朝")
    #expect(Set(ReaderCommand.all.map(\.id)).count == ReaderCommand.all.count)
}

@Test func savedReadingSurvivesCacheAndFinishesOffline() throws {
    var article = story("read")
    article.saved = true
    article.reading = SavedReading(
        at: 2_000_000_000_000, score: 87,
        brief: ReadingBrief(status: "ready", summary: "船の時刻表", topics: ["旅"], questions: ["何時ですか？"]))
    var saved = Snapshot(articles: [article])
    saved.settings.later = LaterOptions(minimum: 80, provider: "ollama")
    var copy = try JSONDecoder().decode(Snapshot.self, from: JSONEncoder().encode(saved))
    #expect(copy.settings.later == saved.settings.later)
    #expect(copy.articles[0].reading?.brief?.questions == ["何時ですか？"])
    copy.apply([
        Change(target: article.id, field: "archive", value: .flag(true), base: article.version)
    ])
    #expect(copy.articles[0].reading?.revision == article.revision)
    #expect(copy.articles[0].reading?.archivedAt != nil)
    #expect(copy.articles[0].reading?.brief?.summary == "船の時刻表")
    let mark = Highlight(id: "a", revision: article.revision, paragraph: 0, start: 0, quote: "船", note: "乗り場", tags: ["港"])
    let op = Change(target: article.id, field: "annotation", value: .annotation(mark), base: article.version)
    copy.apply([try JSONDecoder().decode(Change.self, from: JSONEncoder().encode(op))])
    #expect(copy.articles[0].highlights?.first?.note == "乗り場")
    #expect(copy.articles[0].read)
    #expect(!copy.articles[0].saved)
    #expect(copy.articles[0].paragraphs == article.paragraphs)
}

@Test @MainActor func coalesceMissingFeedIconsAndResetAtLogout() async {
    actor Requests {
        var count = 0
        func load() async throws -> Data {
            count += 1
            try await Task.sleep(for: .milliseconds(10))
            throw URLError(.fileDoesNotExist)
        }
    }
    let requests = Requests()
    let cache = ReaderImages()
    await withTaskGroup(of: Void.self) { tasks in
        for _ in 0..<50 {
            tasks.addTask {
                _ = await cache.thumbnail(key: "feed/icon", maximum: 64) { try await requests.load() }
            }
        }
    }
    _ = await cache.thumbnail(key: "feed/icon", maximum: 64) { try await requests.load() }
    #expect(await requests.count == 1)
    _ = await cache.thumbnail(key: "feed/updated", maximum: 64) { try await requests.load() }
    #expect(await requests.count == 2)
    cache.removeAllObjects()
    _ = await cache.thumbnail(key: "feed/icon", maximum: 64) { try await requests.load() }
    #expect(await requests.count == 3)
    _ = await cache.thumbnail(key: "feed/icon", maximum: 64, retry: true) { try await requests.load() }
    #expect(await requests.count == 4)
    _ = await cache.thumbnail(key: "feed/icon", maximum: 64) { try await requests.load() }
    #expect(await requests.count == 4)
}

@Test func profileSharingAndModelSpecificTranslation() throws {
    let fast = AIProfile(id: "fast", name: "速さ", provider: "mock", model: "small")
    var settings = Preferences()
    settings.ai = AIConfig(profiles: [fast]).assigned("translation", to: "fast").assigned("article", to: "fast")
    let restored = try JSONDecoder().decode(Preferences.self, from: JSONEncoder().encode(settings))
    #expect(restored.ai?.profile("article") == fast)
    #expect(restored.ai?.assigned("article", to: nil).profile("article") == nil)
    var rss = ReadingBrief(status: "ready", summary: nil, topics: [], questions: nil, provider: "mock", model: "large")
    #expect(restored.cached(rss) == nil)
    rss.model = "small"
    #expect(restored.cached(rss) != nil)
}

@Test func sharedDefaultOnlyAppliesToUnassignedTextUses() throws {
    let first = AIProfile(id: "a", name: "日常", provider: "mock", model: "first")
    let other = AIProfile(id: "b", name: "個別", provider: "mock", model: "other")
    var settings = Preferences()
    settings.models = ["mock": ["first", "other"]]
    settings.ai = AIConfig(profiles: [first, other]).assigned("default", to: "a").assigned("article", to: "b")
    let restored = try JSONDecoder().decode(Preferences.self, from: JSONEncoder().encode(settings))
    #expect(restored.models?["mock"] == ["first", "other"])
    #expect(restored.ai?.profile("rssTranslation") == first)
    #expect(restored.ai?.profile("article") == other)
    #expect(restored.ai?.assigned("article", to: nil).profile("article") == first)
    #expect(restored.ai?.profile("selection") == nil)
    #expect(restored.ai?.profile("edition") == nil)
}

@Test func translatedHighlightRetainsItsOwnUTF16Offset() throws {
    let text = "🌊港と港"
    let mark = Highlight(id: "m", revision: 1, paragraph: 0, start: 4, quote: "港", note: "", tags: [], translation: text)
    let copy = try JSONDecoder().decode(Highlight.self, from: JSONEncoder().encode(mark))
    let range = try #require(copy.range(in: text, translated: true))
    #expect(NSRange(range, in: text).location == 4)
    #expect(copy.range(in: text, translated: false) == nil)
    #expect(copy.range(in: text + "。", translated: true) == nil)
}

@Test func syntaxColoursRespectUTF16AndAnnotations() throws {
    let text = "広島 🚢 const"
    let start = (text as NSString).range(of: "const").location
    let mark = Highlight(id: "m", revision: 1, paragraph: 0, start: start, quote: "const", note: "", tags: [])
    let body = highlighted(text, translated: false, highlights: [mark], revision: 1, index: 0,
                           syntax: [[start, text.utf16.count, 0], [-1, 8, 2], [1, 30, 4], [1, 2, 100], []])
    #expect(String(body.characters) == text)
    let range = try #require(body.range(of: "const"))
    #expect(body[range].foregroundColor == Ink.syntax[0])
    #expect(body[range].backgroundColor != nil)
    #expect(body[body.startIndex..<range.lowerBound].foregroundColor == nil)
}

@Test func headingRanksFollowTheArticleRevision() throws {
    var article = story("headings")
    article.headings = ["1": 2, "3": 4]
    let restored = try JSONDecoder().decode(Article.self, from: JSONEncoder().encode(article))
    #expect(restored.headings == article.headings)
    #expect(ReaderType.headingScale.count == 6)
    #expect(zip(ReaderType.headingScale, ReaderType.headingScale.dropFirst()).allSatisfy { $0 > $1 })
}

@Test func savedNoteAndVideoSurviveArticleCache() throws {
    var article = story("video")
    article.video = VideoTranscript(starts: [0, 70], language: "ja", automatic: false)
    article.memos = [Memo(text: "旅行の計画中に気になった", kind: .saved), Memo(text: "来月試す")]
    let copy = try JSONDecoder().decode(Article.self, from: JSONEncoder().encode(article))
    #expect(copy.video?.starts == [0, 70])
    #expect(copy.memos == article.memos)
}

@Test func podcastProgressRoundTripsWithoutChangingReadingPosition() throws {
    var episode = story("episode")
    episode.episode = Episode(audio: "https://example.test/demo.mp3", duration: 81, transcriptUrl: nil,
                              description: nil, starts: [0, 30], chapters: nil)
    let progress = Change(target: episode.id, field: "played", value: .seconds(34), base: 1)
    var state = Snapshot(articles: [episode])
    state.apply([try JSONDecoder().decode(Change.self, from: JSONEncoder().encode(progress))])
    #expect(state.articles.first?.played == 34)
    #expect(state.articles.first?.position == nil)
    #expect(state.articles.first?.episode?.starts == [0, 30])
}

@Test func playbackTimeDistinguishesHours() {
    #expect(timeLabel(0) == "0:00")
    #expect(timeLabel(3599) == "59:59")
    #expect(timeLabel(3607) == "1:00:07")
}

@Test func shareOnlyThePublicPermalinkOrUnsignedAudio() {
    var a = story("link")
    a.episode = Episode(audio: "https://example.test/demo.mp3", duration: nil, transcriptUrl: nil,
                        description: nil, starts: nil, chapters: nil)
    #expect(a.shareURL?.absoluteString == a.url)
    a.url = ""
    #expect(a.shareURL?.absoluteString == a.episode?.audio)
    a.url = "https://example.test/private?Token=value"
    #expect(a.shareURL == nil)
    a.url = "file:///private"
    #expect(a.shareURL == nil)
}

@Test func selectionsUseNativeUTF16RangesAndVerifiedPostDestinations() {
    let text = "🚢 朝の便"
    #expect(SelectablePassage.excerpt(NSRange(location: 3, length: 3), in: text) == "朝の便")
    #expect(SelectablePassage.excerpt(NSRange(location: 1, length: 2), in: text) == nil)
    #expect(SelectablePassage.excerpt(NSRange(location: 2, length: 1), in: text) == nil)
    let key = "did:plc:abcdefghijklmnopqrstuvwx/post/feed1"
    let post = QuotedPost(paragraph: 1, name: "港", handle: "port.test", id: key)
    #expect(post.url?.absoluteString == "https://bsky.app/profile/\(key)")
    #expect(QuotedPost(paragraph: 1, name: "港", handle: "port.test", id: "//site.test").url == nil)
}

@Test func podcastDescriptionKeepsSeekLinksLocalAndChecksUTF16Ranges() throws {
    let text = "⛵️ 0:00"
    let cue = EpisodeLink(start: 3, end: 7, seconds: 0)
    let (_, target) = try #require(cue.target(in: text))
    #expect(EpisodeLink.time(target) == 0)
    #expect(cue.target(in: "0:00") == nil)
    let address = "https://example.org/port"
    let url = EpisodeLink(start: 0, end: address.utf16.count, seconds: nil)
    #expect(url.target(in: address)?.1.absoluteString == address)
    #expect(url.target(in: "file:///tmp/private-file") == nil)
}

@Test func transcriptSpeakerPreservesSelectionAndCurrentTurnUsesElapsedTime() {
    let name = "Alex 🚢 Lee"
    let text = name + "　Next stop."
    #expect(Episode.speaker(in: text) == NSRange(location: 0, length: name.utf16.count))
    #expect(SelectablePassage.excerpt(NSRange(location: name.utf16.count + 1, length: 4), in: text) == "Next")
    for line in ["No speaker.", "　本文", "Alex　", String(repeating: "a", count: 76) + "　Text"] {
        #expect(Episode.speaker(in: line) == nil)
    }
    let episode = Episode(audio: "https://example.test/ferry.mp3", duration: nil, transcriptUrl: nil,
                          description: nil, starts: [2, 30, 30, 3744], chapters: nil)
    #expect(episode.cue(at: 0) == nil)
    #expect(episode.cue(at: 2) == 0)
    #expect(episode.cue(at: 30) == 2)
    #expect(episode.cue(at: 4000) == 3)
    #expect(episode.cue(at: 29) == 0)
}

@Test func pairingCodeAcceptsClipboardGroupsAndFormatsPartialInput() {
    #expect(PairingCode.digits("０１２３-4567 89ab\ncdef") == "0123456789ABCDEF")
    #expect(PairingCode.grouped("0123456789ABCDEF") == "0123 4567 89AB CDEF")
    #expect(PairingCode.grouped("1234") == "1234")
    #expect(PairingCode.grouped("12345") == "1234 5")
    #expect(PairingCode.digits("0123456789abcdef0") == nil)
    #expect(PairingCode.digits("https://example.org") == nil)
}
