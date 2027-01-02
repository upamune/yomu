import Foundation

struct ReadingPosition: Codable, Hashable, Sendable {
    let revision, paragraph, offset: Int
}

struct PodcastChapter: Codable, Sendable {
    let start: Int
    let title: String
}

struct EpisodeLink: Codable, Sendable {
    let start, end: Int
    let seconds: Int?

    func target(in text: String) -> (NSRange, URL)? {
        guard start >= 0, end > start, end <= text.utf16.count else { return nil }
        let range = NSRange(location: start, length: end - start)
        guard let bounds = Range(range, in: text) else { return nil }
        if let seconds, seconds >= 0, let url = URL(string: "yomu-cue://play/\(seconds)") {
            return (range, url)
        }
        guard let url = String(text[bounds]).link else { return nil }
        return (range, url)
    }

    static func time(_ url: URL) -> Int? {
        guard url.scheme == "yomu-cue", url.host == "play" else { return nil }
        return Int(url.lastPathComponent)
    }
}

struct Episode: Codable, Sendable {
    let audio: String
    let duration: Int?
    let transcriptUrl, description: String?
    let starts: [Int]?
    let chapters: [PodcastChapter]?
    var noteLinks: [String: [EpisodeLink]]? = nil

    func cue(at second: Int) -> Int? {
        guard let starts else { return nil }
        var lower = 0, upper = starts.count
        while lower < upper {
            let mid = (lower + upper) / 2
            if starts[mid] <= second { lower = mid + 1 } else { upper = mid }
        }
        return lower == 0 ? nil : lower - 1
    }

    static func speaker(in text: String) -> NSRange? {
        guard let end = text.firstIndex(of: "　"), text.index(after: end) < text.endIndex else { return nil }
        let length = text[..<end].utf16.count
        return (1...75).contains(length) ? NSRange(location: 0, length: length) : nil
    }
}

struct ReadingBrief: Codable, Sendable {
    let status: String
    let summary: String?
    let topics, questions: [String]?
    var chapters: [PodcastChapter]? = nil
    var books, guests: [String]?
    var provider: String? = nil
    var translation: [String]? = nil
    var model: String? = nil
    var reasoning: String? = nil
}
struct Memo: Identifiable, Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable { case saved, note, ai }
    var id = UUID().uuidString
    var text: String
    var kind: Kind = .note
    var createdAt = Int64(Date().timeIntervalSince1970 * 1000)
}
struct Highlight: Identifiable, Codable, Sendable {
    let id: String
    let revision, paragraph: Int
    var createdAt: Int64? = nil
    var seconds: Int? = nil
    var start: Int
    var quote, note: String
    var tags: [String]
    var translation: String? = nil

    func range(in text: String, translated: Bool) -> Range<String.Index>? {
        guard translation == (translated ? text : nil),
              let range = Range(NSRange(location: start, length: quote.utf16.count), in: text),
              text[range] == quote else { return nil }
        return range
    }
}
struct SavedReading: Codable, Sendable {
    var parallel: Bool? = nil
    var archivedAt: Int64? = nil
    var revision: Int? = nil
    let at: Int64
    let score: Int?
    let brief: ReadingBrief?
}
struct RssOptions: Codable, Equatable, Sendable {
    var provider = ""
    var feeds: [String] = []
    var folders: [String] = []
}

struct LaterOptions: Codable, Equatable, Sendable {
    var minimum = 0
    var provider = ""
}

struct ArticleInsert: Codable, Sendable {
    let before: Int
    let kind, label: String
    let url, caption: String?
    let lines: [String]?
}

struct VideoTranscript: Codable, Sendable {
    let starts: [Int]
    let language: String
    let automatic: Bool
}

struct QuotedPost: Codable, Sendable {
    let paragraph: Int
    let name: String
    let handle: String
    let id: String?
    var url: URL? {
        guard let id else { return nil }
        if id.wholeMatch(of: #/did:(plc:[a-z2-7]{24}|web:[a-z0-9.-]{1,253})/post/[a-zA-Z0-9_-]{1,80}/#) != nil {
            return URL(string: "https://bsky.app/profile/\(id)")
        }
        guard (1...20).contains(id.count), id.allSatisfy({ $0.isASCII && $0.isNumber }) else { return nil }
        return URL(string: "https://x.com/i/status/\(id)")
    }
}

struct Article: Identifiable, Codable, Sendable {
    var quotedPost: QuotedPost? = nil
    var memos: [Memo]? = nil
    var episode: Episode?
    var played: Int?
    var speech: String?
    var speechSeconds: Int?
    var video: VideoTranscript? = nil
    var id, sourceId, source, title, url: String
    var reading: SavedReading? = nil
    var rss: ReadingBrief? = nil
    var highlights: [Highlight]? = nil
    var duplicateOf: String? = nil
    var content: String? = nil
    var storyId: String? = nil
    var image: String?
    var author: String?
    var attachments: [String]?
    var published: Int64
    var position: ReadingPosition?
    var paragraphs: [String]
    var codeBlocks: [String: String]?
    var inserts: [ArticleInsert]?
    var headings: [String: Int]?
    var syntax: [String: [[Int]]]?
    var revision: Int
    var tags: [String]
    var read, saved, muted: Bool
    var level, manual: String
    var score: Int
    var reason: String
    var version: Int
    var date: Date { Date(timeIntervalSince1970: Double(published) / 1000) }

    var excerpt: String? {
        guard let text = rss?.summary ?? reading?.brief?.summary ?? paragraphs.first else { return nil }
        let lead = String(text.prefix(161)).trimmed
        var first: String?
        lead.enumerateSubstrings(in: lead.startIndex..<lead.endIndex, options: .bySentences) { sentence, _, _, stop in
            if let sentence, sentence.utf16.count <= 160 { first = sentence.trimmed }
            stop = true
        }
        return first
    }

    func cite(_ index: Int, quote: String? = nil) -> Citation? {
        guard paragraphs.indices.contains(index) else { return nil }
        let excerpt = quote ?? String(paragraphs[index].prefix(350))
        guard !excerpt.isEmpty, paragraphs[index].contains(excerpt) else { return nil }
        return Citation(articleId: id, revision: revision, paragraph: index, quote: excerpt)
    }
}

struct Source: Identifiable, Codable, Sendable {
    let id, title, url: String
    var folder: String
    var single: Bool? = nil
    var extraFolders: [String]? = nil
    var folderNames: [String] { ([folder] + (extraFolders ?? [])).filter { !$0.isEmpty } }
    var muted, blocked: Bool
    let status: String
    let render: Bool
    let icon: String?
}

struct Citation: Hashable, Codable, Sendable {
    let articleId: String
    let revision, paragraph: Int
    let quote: String
}

struct Proposal: Identifiable, Codable, Sendable {
    let id, kind, title, before, after: String
    let warnings: [String]
    let citations: [Citation]
}

struct AgentTurn: Codable, Sendable {
    var items: [String]? = nil
    let state: String
    let details: [String]
    let expires: Int64?
}

struct WebResearch: Codable, Sendable {
    struct Source: Codable, Sendable {
        let title, url: String
    }
    let query: String?
    let sources: [Source]
}

struct Message: Identifiable, Codable, Sendable {
    var web: WebResearch? = nil
    var agent: AgentTurn? = nil
    let id, thread, provider, role, text: String
    var pending: Bool? = nil
    let citations: [Citation]
    let at: Int64
}

struct Issue: Identifiable, Codable, Sendable {
    struct Topic: Codable, Sendable {
        let kind, title, summary: String
        let articleIds: [String]

        var label: String {
            switch kind {
            case "lead": "今日の重要ニュース"
            case "interest": "関心のある話題"
            case "update": "続報"
            case "discover": "新しい発見"
            default: kind
            }
        }
    }
    struct Item: Codable, Sendable {
        let articleId: String
        let revision: Int
        let title: String
    }
    let id, title: String
    let at: Int64
    let summary: String
    let topics: [Topic]
    let generated: Bool
    let items: [Item]
}

struct Delivery: Identifiable, Codable, Sendable {
    let id, channel, status: String
    let at: Int64
    let title: String
}

struct Route: Codable, Equatable, Sendable {
    var enabled = false
    var mode = "edition"
    var filter = "picks"
}

struct Preferences: Codable, Equatable, Sendable {
    var days = 21
    var enabled = true
    var searches: [String] = []
    var times = ["07:30"]
    var weekdays = [1, 2, 3, 4, 5]
    var zone = "Asia/Tokyo"
    var email = Route()
    var webhook = Route()
    var rss: RssOptions? = nil
    var later: LaterOptions? = nil
    var providers: [String] = []
    var ai: AIConfig? = nil
    var models: [String: [String]]? = nil
    var vampBaseUrl: String? = nil
    var reasoningLevels: [String: [String]]? = nil
    var generalProviders: [String] { providers.filter { $0 != "plamo" } }
}

struct VampRequest: Encodable, Sendable {
    var baseUrl: String? = nil
    var apiKey: String? = nil
    var disconnect: Bool? = nil
}

struct Snapshot: Codable, Sendable {
    struct Removed: Codable, Sendable { let kind, id: String }
    var cursor = 0
    var more: Bool?
    var reset = false
    var deleted: [Removed] = []
    var settings = Preferences()
    var articles: [Article] = []
    var sources: [Source] = []
    var proposals: [Proposal] = []
    var messages: [Message] = []
    var issues: [Issue] = []
    var deliveries: [Delivery] = []

    init(
        cursor: Int = 0, more: Bool? = nil, reset: Bool = false, deleted: [Removed] = [],
        settings: Preferences = Preferences(), articles: [Article] = [], sources: [Source] = [],
        proposals: [Proposal] = [], messages: [Message] = [], issues: [Issue] = [],
        deliveries: [Delivery] = []
    ) {
        self.cursor = cursor
        self.more = more
        self.reset = reset
        self.deleted = deleted
        self.settings = settings
        self.articles = articles
        self.sources = sources
        self.proposals = proposals
        self.messages = messages
        self.issues = issues
        self.deliveries = deliveries
    }

    private struct CachedIssue: Decodable {
        let value: Issue?

        init(from decoder: Decoder) throws {
            value = try? Issue(from: decoder)
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        cursor = try container.decodeIfPresent(Int.self, forKey: .cursor) ?? 0
        more = try container.decodeIfPresent(Bool.self, forKey: .more)
        reset = try container.decodeIfPresent(Bool.self, forKey: .reset) ?? false
        deleted = try container.decodeIfPresent([Removed].self, forKey: .deleted) ?? []
        settings = try container.decodeIfPresent(Preferences.self, forKey: .settings) ?? Preferences()
        articles = try container.decodeIfPresent([Article].self, forKey: .articles) ?? []
        sources = try container.decodeIfPresent([Source].self, forKey: .sources) ?? []
        proposals = try container.decodeIfPresent([Proposal].self, forKey: .proposals) ?? []
        messages = try container.decodeIfPresent([Message].self, forKey: .messages) ?? []
        issues = try container.decodeIfPresent([CachedIssue].self, forKey: .issues)?.compactMap(\.value) ?? []
        deliveries = try container.decodeIfPresent([Delivery].self, forKey: .deliveries) ?? []
    }

    mutating func merge(_ delta: Snapshot) {
        let removedIDs = Dictionary(grouping: delta.deleted, by: \.kind)
        func apply<Row: Identifiable>(
            _ kind: String, _ rows: inout [Row], _ changes: [Row], order: ((Row, Row) -> Bool)? = nil
        ) where Row.ID == String {
            guard delta.reset || !changes.isEmpty || removedIDs[kind] != nil else { return }
            let removed = Set(removedIDs[kind, default: []].map(\.id))
            let updated = Set(changes.map(\.id))
            let retained = delta.reset ? [] : rows.filter { !updated.contains($0.id) && !removed.contains($0.id) }
            rows = changes + retained
            if let order { rows.sort(by: order) }
        }
        cursor = delta.cursor
        settings = delta.settings
        apply("articles", &articles, delta.articles) { $0.published > $1.published }
        apply("sources", &sources, delta.sources) { $0.title < $1.title }
        apply("proposals", &proposals, delta.proposals)
        apply("messages", &messages, delta.messages) { $0.at < $1.at }
        apply("issues", &issues, delta.issues) { $0.at > $1.at }
        apply("deliveries", &deliveries, delta.deliveries) { $0.at > $1.at }
    }

    mutating func apply(_ edits: [Change]) {
        guard let first = edits.first else { return }
        if edits.count == 1 {
            let index = articles.firstIndex { $0.id == first.target }
            let source = index == nil ? sources.firstIndex { $0.id == first.target } : nil
            apply(first, article: index, source: source)
            return
        }
        // Index once per batch, retaining the order of edits for each target.
        let articleIndex = Dictionary(articles.indices.map { (articles[$0].id, $0) }, uniquingKeysWith: { a, _ in a })
        let sourceIndex = Dictionary(sources.indices.map { (sources[$0].id, $0) }, uniquingKeysWith: { a, _ in a })
        for edit in edits {
            apply(edit, article: articleIndex[edit.target], source: sourceIndex[edit.target])
        }
    }

    private mutating func apply(_ operation: Change, article: Int?, source: Int?) {
        if let i = article {
            switch (operation.field, operation.value) {
            case ("read", .flag(let flag)): articles[i].read = flag
            case ("memo", .memo(let memo)):
                articles[i].memos = ([memo] + (articles[i].memos ?? []).filter { $0.id != memo.id }).sorted { $0.createdAt > $1.createdAt }
            case ("memo", .text(let id)): articles[i].memos?.removeAll { $0.id == id }
            case ("saved", .flag(let flag)):
                articles[i].saved = flag
                if flag { articles[i].reading?.archivedAt = nil } else { articles[i].reading = nil }
            case ("archive", .flag(true)):
                let now = Int64(Date().timeIntervalSince1970 * 1000)
                var reading = articles[i].reading ?? SavedReading(at: now, score: nil, brief: nil)
                reading.archivedAt = now
                reading.revision = articles[i].revision
                articles[i].reading = reading
                articles[i].saved = false
                articles[i].read = true
            case ("annotation", .annotation(let mark)):
                articles[i].highlights = (articles[i].highlights ?? []).filter { $0.id != mark.id } + [mark]
            case ("annotation", .text(let id)): articles[i].highlights?.removeAll { $0.id == id }
            case ("muted", .flag(let flag)): articles[i].muted = flag
            case ("tags", .tags(let list)): articles[i].tags = list
            case ("played", .seconds(let p)): articles[i].played = p
            case ("position", .position(let position)): articles[i].position = position
            case ("manual", .text(let level)):
                articles[i].manual = level
                if level != "inherit" { articles[i].level = level }
            default: break
            }
        } else if let i = source {
            switch (operation.field, operation.value) {
            case ("folder", .tags(let names)):
                sources[i].folder = names.first ?? ""
                sources[i].extraFolders = Array(names.dropFirst())
            case ("blocked", .flag(let flag)): sources[i].blocked = flag
            case ("sourceMuted", .flag(let flag)): sources[i].muted = flag
            default: break
            }
        }
    }
}

struct Change: Identifiable, Codable, Sendable {
    var id = UUID().uuidString
    let target, field: String
    let value: Value
    var base: Int

    enum Value: Codable, Sendable {
        case seconds(Int)
        case flag(Bool)
        case text(String)
        case tags([String])
        case annotation(Highlight)
        case memo(Memo)
        case position(ReadingPosition)

        init(from decoder: Decoder) throws {
            let single = try decoder.singleValueContainer()
            if let b = try? single.decode(Bool.self) {
                self = .flag(b)
            } else if let p = try? single.decode(Int.self) {
                self = .seconds(p)
            } else if let s = try? single.decode(String.self) {
                self = .text(s)
            } else if let t = try? single.decode([String].self) {
                self = .tags(t)
            } else if let m = try? single.decode(Memo.self) {
                self = .memo(m)
            } else if let h = try? single.decode(Highlight.self) {
                self = .annotation(h)
            } else {
                self = .position(try single.decode(ReadingPosition.self))
            }
        }

        func encode(to encoder: Encoder) throws {
            var single = encoder.singleValueContainer()
            switch self {
            case .seconds(let p): try single.encode(p)
            case .flag(let b): try single.encode(b)
            case .text(let s): try single.encode(s)
            case .tags(let t): try single.encode(t)
            case .annotation(let h): try single.encode(h)
            case .memo(let m): try single.encode(m)
            case .position(let p): try single.encode(p)
            }
        }
    }
}

struct Empty: Codable, Sendable {}
struct Device: Identifiable, Decodable, Sendable { let id, name: String }
struct LinkCandidate: Decodable, Sendable {
    let url, title: String
    let headlines: [String]?
}
struct Discovery: Decodable, Sendable { let feeds, links: [LinkCandidate] }
struct Subscription: Encodable, Sendable {
    let url, folder: String
    let render: Bool
    let examples: [String]?
    let sourceId: String?
    var fromArticleId: String? = nil
}
struct Question: Encodable, Sendable {
    var usage: String? = nil
    let web: Bool
    let provider, question: String
    let thread: String?
    let articleIds: [String]
    let selection: String?
    let revision: Int?
    let issueId: String?
    let history: [String]?
    var paragraph: Int? = nil
    var translated: Bool? = nil
}
