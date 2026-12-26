import Foundation

struct ReadingPosition: Codable, Hashable, Sendable {
    let revision, paragraph, offset: Int
}

struct Article: Identifiable, Codable, Sendable {
    var id, sourceId, source, title, url: String
    var storyId: String? = nil
    var image: String?
    var author: String?
    var attachments: [String]?
    var published: Int64
    var position: ReadingPosition?
    var paragraphs: [String]
    var revision: Int
    var tags: [String]
    var read, saved, muted: Bool
    var level, manual: String
    var score: Int
    var reason: String
    var version: Int
    var date: Date { Date(timeIntervalSince1970: Double(published) / 1000) }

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

struct Page: Identifiable, Codable, Sendable {
    let id, title, markdown: String
    let version: Int
    let citations: [Citation]
    let backlinks: [String]
}

struct Proposal: Identifiable, Codable, Sendable {
    let id, kind, title, before, after: String
    let warnings: [String]
    let citations: [Citation]
}

struct Message: Identifiable, Codable, Sendable {
    let id, thread, provider, role, text: String
    let citations: [Citation]
    let at: Int64
}

struct Issue: Identifiable, Codable, Sendable {
    struct Item: Codable, Sendable {
        let articleId: String
        let revision: Int
        let title: String
    }
    let id, title: String
    let at: Int64
    let summary: String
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
    var providers: [String] = []
}

struct Snapshot: Codable, Sendable {
    struct Removed: Codable, Sendable { let kind, id: String }
    var cursor = 0
    var reset = false
    var deleted: [Removed] = []
    var settings = Preferences()
    var articles: [Article] = []
    var sources: [Source] = []
    var pages: [Page] = []
    var proposals: [Proposal] = []
    var messages: [Message] = []
    var issues: [Issue] = []
    var deliveries: [Delivery] = []

    mutating func merge(_ delta: Snapshot) {
        func apply<Row: Identifiable>(_ kind: String, _ rows: [Row], _ changes: [Row]) -> [Row]
        where Row.ID == String {
            let removed = Set(delta.deleted.filter { $0.kind == kind }.map(\.id))
            let updated = Set(changes.map(\.id))
            let retained = delta.reset ? [] : rows.filter { !updated.contains($0.id) && !removed.contains($0.id) }
            return changes + retained
        }
        cursor = delta.cursor
        settings = delta.settings
        articles = apply("articles", articles, delta.articles).sorted { $0.published > $1.published }
        sources = apply("sources", sources, delta.sources).sorted { $0.title < $1.title }
        pages = apply("pages", pages, delta.pages).sorted { $0.title < $1.title }
        proposals = apply("proposals", proposals, delta.proposals)
        messages = apply("messages", messages, delta.messages).sorted { $0.at < $1.at }
        issues = apply("issues", issues, delta.issues).sorted { $0.at > $1.at }
        deliveries = apply("deliveries", deliveries, delta.deliveries).sorted { $0.at > $1.at }
    }

    mutating func apply(_ operation: Change) {
        let target = operation.target
        if let i = articles.firstIndex(where: { $0.id == target }) {
            switch (operation.field, operation.value) {
            case ("read", .flag(let flag)): articles[i].read = flag
            case ("saved", .flag(let flag)): articles[i].saved = flag
            case ("muted", .flag(let flag)): articles[i].muted = flag
            case ("tags", .tags(let list)): articles[i].tags = list
            case ("position", .position(let position)): articles[i].position = position
            case ("manual", .text(let level)):
                articles[i].manual = level
                if level != "inherit" { articles[i].level = level }
            default: break
            }
        } else if let i = sources.firstIndex(where: { $0.id == target }) {
            switch (operation.field, operation.value) {
            case ("folder", .text(let name)):
                sources[i].folder = name
                sources[i].extraFolders = []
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
        case flag(Bool)
        case text(String)
        case tags([String])
        case position(ReadingPosition)

        init(from decoder: Decoder) throws {
            let single = try decoder.singleValueContainer()
            if let b = try? single.decode(Bool.self) {
                self = .flag(b)
            } else if let s = try? single.decode(String.self) {
                self = .text(s)
            } else if let t = try? single.decode([String].self) {
                self = .tags(t)
            } else {
                self = .position(try single.decode(ReadingPosition.self))
            }
        }

        func encode(to encoder: Encoder) throws {
            var single = encoder.singleValueContainer()
            switch self {
            case .flag(let b): try single.encode(b)
            case .text(let s): try single.encode(s)
            case .tags(let t): try single.encode(t)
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
}
struct Question: Encodable, Sendable {
    let provider, question: String
    let thread: String?
    let articleIds: [String]
    let selection: String?
    let revision: Int?
    let pageId, issueId: String?
    let history: [String]
}
struct Patch: Encodable, Sendable {
    let title, markdown: String
    let base: Int
    let citations: [Citation]
    let pageId: String?
}
struct FileExport: Decodable, Sendable { let files: [String: String] }
