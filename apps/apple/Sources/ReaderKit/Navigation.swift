import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

enum Shelf: Hashable {
    case all, unread, saved, podcasts, archive, duplicates, picks, stars, muted
    case source(String)
    case folder(String)
    case tag(String)
    var label: String {
        switch self {
        case .all: "すべての記事"
        case .unread: "未読"
        case .archive: "読了"
        case .duplicates: "重複記事"
        case .podcasts: "ポッドキャスト"
        case .saved: "あとで読む"
        case .picks: "ピックアップ"
        case .stars: "スター"
        case .muted: "ミュート"
        case .source(let name), .folder(let name): name
        case .tag(let tag): "#\(tag)"
        }
    }
    var icon: String {
        switch self {
        case .all: "tray.full"
        case .unread: "circle.fill"
        case .archive: "archivebox"
        case .duplicates: "doc.on.doc"
        case .podcasts: "headphones"
        case .saved: "bookmark"
        case .picks: "sparkles"
        case .stars: "star"
        case .muted: "speaker.slash"
        case .source: "dot.radiowaves.left.and.right"
        case .folder: "folder"
        case .tag: "tag"
        }
    }
}

struct Discussion {
    let id = UUID()
    var title: String
    var agent = false
    var ids: [String] = []
    var selection: String?
    var translated: Bool?
    var revision: Int?
    var paragraph: Int?
    var issueId: String?
}

enum Panel: Identifiable {
    case memos, notes, research, annotation(Article, Highlight)
    case palette
    case feedback(Article)
    case sidebar
    case subscribe(String, Source? = nil, feed: Bool = true, from: Article? = nil)
    case sources, preferences, devices, briefing, conflicts, assessment, keys
    case chat(Discussion)
    case tags(Article)
    case proposals
    case review(Proposal)
    var besideReader: Bool {
        switch self {
        case .annotation, .memos, .notes, .chat, .review, .proposals: true
        default: false
        }
    }
    var id: String {
        switch self {
        case .notes: "ハイライト"
        case .memos: "メモ"
        case .research: "ライブラリに質問"
        case .annotation: "ハイライトと注釈"
        case .palette: "コマンド"
        case .feedback: "スターと強調"
        case .sidebar: "ライブラリ"
        case .subscribe(_, let source, _, let from): from != nil ? "購読先を選ぶ" : source == nil ? "URL を追加" : "抽出規則を修正"
        case .sources: "購読元の管理"
        case .preferences: "設定と配信"
        case .devices: "端末の管理"
        case .conflicts: "同期の競合"
        case .briefing: "朝のブリーフィング"
        case .assessment: "おすすめの評価"
        case .keys: "ショートカット"
        case .chat(let discussion): discussion.agent ? "AI アシスタント" : "記事に質問"
        case .tags: "タグを編集"
        case .proposals: "変更案"
        case .review: "変更案を確認"
        }
    }
}

@Observable @MainActor
final class Reader {
    let library: Library
    var shelf = Shelf.all
    var search = ""
    var jumping = false
    var jumpTask: Task<Void, Never>?
    var translation = ReadingText()
    private(set) var refreshingArticle = false
    private(set) var imageRetry = 0
    private var retainedUnread: Set<String> = []

    func retainUnread(_ articles: [Article]) {
        guard shelf == .unread else { return }
        let ids = Set(articles.filter { !$0.read }.map(\.id))
        guard !ids.isSubset(of: retainedUnread) else { return }
        retainedUnread.formUnion(ids)
    }

    enum ArticleUpdate: String, Encodable, Sendable {
        case expand, extract, generate, summary, transcribe
    }

    private struct Refresh: Encodable, Sendable {
        let id: String
        let revision: Int
        let action: ArticleUpdate
    }

    func expandExcerpt(_ article: Article) async {
        guard article.episode == nil || article.episode?.transcriptUrl != nil, article.content == "partial", library.syncError == nil else { return }
        do {
            try await Task.sleep(for: .milliseconds(300))
            guard pinned?.id == article.id, current?.revision == article.revision else { return }
            let _: Article = try await library.api.post("article-refresh",
                Refresh(id: article.id, revision: article.revision, action: .expand))
            await library.sync()
        } catch { /* The cached excerpt remains available offline. */ }
    }

    func refreshArticle(_ action: ArticleUpdate) {
        guard !refreshingArticle, let article = pinned, article.revision == current?.revision else { return }
        refreshingArticle = true
        Task {
            defer { refreshingArticle = false }
            do {
                let updated: Article = try await library.api.post("article-refresh",
                    Refresh(id: article.id, revision: article.revision, action: action))
                await library.sync()
                guard pinned?.id == article.id, pinned?.revision == article.revision else { return }
                if updated.revision != article.revision {
                    select(updated, exact: true)
                    library.notice = "本文を更新しました"
                } else if action == .extract {
                    imageRetry += 1
                    library.notice = "記事を再読み込みしました"
                } else {
                    if action == .generate { translation = ReadingText() }
                    library.notice = "生成を開始しました"
                }
            } catch { library.notice = error.localizedDescription }
        }
    }
    var memoDrafts: [String: String] = [:]
    var panel: Panel?
    var pinned: Article?
    var paragraph: Int?
    var comparison: Set<String> = []
    var question = ""
    var thread: String?
    var agentThread: String?
    var agentDraft = ""
    var sendingQuestion: (discussion: UUID, text: String)?
    var isSearching = false
    var selectedParagraph: Int?
    var searchFocused = false
    var firstRow: String?
    private var opening = UUID()

    init(library: Library) { self.library = library }

    var title: String {
        if case .source(let id) = shelf { return library.state.sources.first { $0.id == id }?.title ?? "購読" }
        return shelf.label
    }

    var rows: [Article] {
        let sources = Dictionary(library.state.sources.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let keys = search.split(whereSeparator: \.isWhitespace).map { $0.precomposedStringWithCompatibilityMapping }
        let rows = library.state.articles.filter { item in
            let source = sources[item.sourceId]
            let muted = item.muted || source?.muted == true
            let match: Bool =
                switch shelf {
                case .archive: item.reading?.archivedAt != nil
                case .duplicates: item.duplicateOf != nil
                case .all: item.duplicateOf == nil
                case .unread: (!item.read || retainedUnread.contains(item.id)) && !muted && item.duplicateOf == nil
                case .podcasts: item.episode != nil
                case .saved: item.saved
                case .picks: item.level != "off" && !muted && item.duplicateOf == nil
                case .stars: item.level == "star"
                case .muted: muted
                case .source(let id): item.sourceId == id
                case .folder(let folder): source?.folderNames.contains(folder) == true
                case .tag(let tag): item.tags.contains(tag)
                }
            guard match, !keys.isEmpty else { return match }
            let text = ([item.title, item.source] + (item.memos ?? []).map(\.text) + item.tags + item.paragraphs).joined(separator: " ")
                .precomposedStringWithCompatibilityMapping
            return keys.allSatisfy { text.localizedCaseInsensitiveContains($0) }
        }
        if shelf == .archive { return rows.sorted { ($0.reading?.archivedAt ?? 0) > ($1.reading?.archivedAt ?? 0) } }
        if shelf == .saved {
            return rows.sorted { ($0.reading?.at ?? $0.published) > ($1.reading?.at ?? $1.published) }
        }
        return shelf == .picks ? rows.sorted { $0.score > $1.score } : rows
    }

    var current: Article? {
        guard let pinned else { return nil }
        return library.state.articles.first(where: { $0.id == pinned.id }) ?? pinned
    }

    func filter(_ shelf: Shelf, query: String = "") {
        if shelf != .unread {
            retainedUnread.removeAll()
        }
        self.shelf = shelf
        search = query
        isSearching = !query.isEmpty
        if shelf == .unread {
            retainUnread(rows)
        }
        pinned = nil
        comparison = []
        firstRow = nil
        panel = nil
    }

    func highlight(_ index: Int? = nil, translated: Bool = false, seconds: Int? = nil) {
        let i = index ?? selectedParagraph ?? paragraph ?? 0
        guard let a = pinned, a.paragraphs.indices.contains(i) else { return }
        let line = a.codeBlocks?[String(i)] == nil && (translated || translation.mode == "3") ? translation.lines[i] : nil
        panel = .annotation(a, Highlight(id: UUID().uuidString, revision: a.revision, paragraph: i,
            seconds: seconds ?? a.episode?.starts.flatMap { $0.indices.contains(i) ? $0[i] : nil }, start: 0, quote: seconds == nil ? (line ?? a.paragraphs[i]) : String((line ?? a.paragraphs[i]).prefix(2000)), note: "", tags: seconds == nil ? [] : ["クリップ"], translation: line))
    }

    func select(_ article: Article, at target: Int? = nil, exact: Bool = false, openingShare: Bool = false) {
        if !exact, shelf == .archive, let revision = article.reading?.revision, revision != article.revision {
            Task { await open(article.id, revision: revision, at: target) }
            return
        }
        opening = UUID()
        let changed = pinned?.id != article.id || pinned?.revision != article.revision
        if changed { translation = ReadingText() }
        pinned = article
        selectedParagraph = target.flatMap { article.paragraphs.indices.contains($0) ? $0 : nil }
        if let selectedParagraph {
            paragraph = selectedParagraph
        } else if let position = article.position, position.revision == article.revision,
            article.paragraphs.indices.contains(position.paragraph)
        {
            paragraph = position.paragraph
        } else {
            paragraph = nil
        }
        if let current, !current.read {
            if shelf == .unread { retainedUnread.insert(current.id) }
            library.update(current, "read", .flag(true))
        }
        panel = nil
        if (changed || openingShare), !exact, target == nil, article.saved, article.reading?.parallel == true,
            !article.paragraphs.isEmpty, !library.preferred("translation").isEmpty || library.state.settings.cached(article.rss)?.translation != nil {
            translate("2")
        }
    }

    func open(_ id: String, revision: Int? = nil, at paragraph: Int? = nil, mark: Highlight? = nil) async {
        let request = UUID()
        opening = request
        do {
            let article = try await library.revision(id, revision)
            if opening == request, library.session != nil {
                select(article, at: paragraph, exact: true)
                if let mark {
                    translation = ReadingText()
                    if let text = mark.translation {
                        translation = ReadingText(single: mark.paragraph, lines: [mark.paragraph: text], saved: true)
                    }
                }
            }
        } catch { library.notice = error.localizedDescription }
    }

    func navigate(_ direction: Int) {
        let rows = rows
        let index = rows.firstIndex { $0.id == pinned?.id } ?? (direction > 0 ? -1 : rows.count)
        let next = index + direction
        if rows.indices.contains(next) { select(rows[next]) }
    }

    func finishLater() {
        guard shelf == .saved, let current, current.saved else { return }
        let queue = rows
        let index = queue.firstIndex { $0.id == current.id }
        let following = index.flatMap { queue.dropFirst($0 + 1).first } ?? queue.first { $0.id != current.id }
        library.update(current,"archive",.flag(true))
        guard self.current?.saved == false else { return }
        if let following { select(following) } else { filter(.saved) }
    }

    func perform(_ key: Character) {
        switch key {
        case "l": panel = .subscribe("", feed: false)
        case "e": finishLater()
        case "j": navigate(1)
        case "k": navigate(-1)
        case "m": if let current { library.update(current, "read", .flag(!current.read)) }
        case "s": if let current { library.update(current, "saved", .flag(!current.saved)) }
        case "f":
            if let current { library.update(current, "manual", .text(current.level == "star" ? "off" : "star")) }
        case "/":
            isSearching = true
            searchFocused = true
        case "?": panel = .keys
        case "o":
            if let url = current?.url.link {
                #if os(macOS)
                NSWorkspace.shared.open(url)
                #elseif os(iOS)
                UIApplication.shared.open(url)
                #endif
            }
        default: break
        }
    }

    func fromURL(_ url: URL) async {
        guard url.scheme == "yomu", let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return
        }
        func value(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value }
        switch parts.host {
        case "article":
            guard let id = url.pathComponents.dropFirst().first else { return }
            await open(id, revision: value("revision").flatMap(Int.init), at: value("paragraph").flatMap(Int.init))
        case "subscribe":
            if let link = value("url") { panel = .subscribe(link) }
        case "issues": panel = .briefing
        default: break
        }
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var link: URL? {
        guard let url = URL(string: self), ["https", "http"].contains(url.scheme), url.host != nil,
            url.user == nil, url.password == nil
        else { return nil }
        return url
    }
}
