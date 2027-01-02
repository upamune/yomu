import CoreGraphics
import Foundation
import Observation

@Observable @MainActor
final class Library {
    static let shared = Library()
    let images = ReaderImages()
    let audio = EpisodeAudio()
    private var cache: Cache?
    private var committed = Snapshot()
    private(set) var state = Snapshot() {
        didSet {
            articleIndices = nil
            savedURLs = nil
        }
    }
    @ObservationIgnored private var articleIndices: [String: Int]?

    @ObservationIgnored private var savedURLs: Set<String>?

    func hasSaved(_ url: String) -> Bool {
        let articles = state.articles
        if savedURLs == nil { savedURLs = Set(articles.lazy.filter(\.saved).map(\.url)) }
        return savedURLs?.contains(url) == true
    }

    func article(_ id: String) -> Article? {
        let articles = state.articles
        if articleIndices == nil {
            articleIndices = Dictionary(articles.indices.map { (articles[$0].id, $0) }, uniquingKeysWith: { first, _ in first })
        }
        guard let index = articleIndices?[id] else { return nil }
        return articles[index]
    }

    private(set) var pending: [Change] = []
    private(set) var conflicts: [Change] = []
    private(set) var session: Session? {
        didSet {
            preferredID = session.flatMap { UserDefaults.standard.string(forKey: "aiProvider." + $0.deviceId) }
        }
    }
    private var preferredID: String?

    var preferredProvider: String {
        let available = state.settings.generalProviders
        guard let preferredID else { return available.first ?? "" }
        return available.contains(preferredID) ? preferredID : ""
    }

    func preferred(_ usage: String) -> String {
        guard let selected = state.settings.ai?.profile(usage) else { return preferredProvider }
        return state.settings.providers.contains(selected.provider) ? selected.provider : ""
    }

    func providerTitle(_ id: String, for usage: String) -> String {
        let label = providerLabel(id)
        guard let p = state.settings.ai?.profile(usage), p.provider == id else { return label }
        return label + " · " + p.model
    }

    func chooseProvider(_ id: String) {
        guard let session, state.settings.generalProviders.contains(id) else { return }
        preferredID = id
        UserDefaults.standard.set(id, forKey: "aiProvider." + session.deviceId)
    }

    private(set) var syncing = false
    private var repeatSync = false
    private(set) var syncError: String?
    var notice: String?

    static let macAddress = "http://127.0.0.1:43189"
    var isLocalMac: Bool {
        #if os(macOS)
            session?.origin.absoluteString == Self.macAddress
        #else
            false
        #endif
    }
    func providerLabel(_ provider: String) -> String {
        switch provider {
        case "ollama": isLocalMac ? "この Mac の Ollama" : "Ollama"
        case "plamo": "PLaMo 翻訳"
        case "ollama-cloud": "Ollama Cloud"
        case "chatgpt": "ChatGPT（Codex）"
        case "claude": "Claude（Claude Code）"
        case "gemini": "Gemini（Antigravity）"
        case "fireworks": "Fireworks"
        case "vamp": "vamp"
        case "mock": "動作確認用"
        default: provider
        }
    }

    var api: API {
        get throws {
            guard let session else { throw Problem("端末を登録してください。") }
            return API(origin: session.origin, token: session.token)
        }
    }

    private init() {
        do {
            let cache = try Cache.open()
            self.cache = cache
            guard let session = try Credentials.load() else {
                try cache.clear()
                return
            }
            let owner = try cache.read(.owner, fallback: "")
            if owner != session.deviceId {
                try cache.clear()
                try cache.write(.owner, session.deviceId)
            }
            committed = try cache.initialSnapshot()
            pending = try cache.read(.pending, fallback: [Change]())
            conflicts = try cache.read(.conflicts, fallback: [Change]())
            self.session = session
            rebuild()
        } catch { notice = error.localizedDescription }
    }

    #if os(macOS)
        private var attemptedLocalPairing = false

        func connectLocalIfRequested() async {
            guard !attemptedLocalPairing, session == nil, notice == nil,
                CommandLine.arguments.contains("--connect-local")
            else { return }
            attemptedLocalPairing = true
            do {
                // LaunchServices passes a private file descriptor, never the code in argv or a URL.
                let data = try await Task.detached {
                    try FileHandle.standardInput.read(upToCount: 128) ?? Data()
                }.value
                let code = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                guard code.count == 16, code.allSatisfy({ $0.isHexDigit }) else {
                    throw Problem("この Mac のワンタイムコードを読み取れませんでした。")
                }
                try await pair(Self.macAddress, code: code, name: "この Mac")
            } catch { notice = error.localizedDescription }
        }
    #endif

    func pair(_ host: String, code: String, name: String) async throws {
        struct Pairing: Decodable { let token, deviceId: String }
        guard let cache else { throw Problem("端末のデータ領域を開けません。") }
        let origin = try API.origin(host)
        let pairing: Pairing = try await API(origin: origin, token: nil)
            .post("pair", ["code": code.trimmingCharacters(in: .whitespacesAndNewlines), "name": name])
        let session = Session(origin: origin, deviceId: pairing.deviceId, token: pairing.token)
        try cache.clear()
        try cache.write(.owner, session.deviceId)
        try Credentials.save(session)
        self.session = session
        await sync()
    }

    func signOut() async {
        guard let session else { return }
        let api = API(origin: session.origin, token: session.token)
        forget()
        do {
            let _: Empty = try await api.post("logout", Empty())
        } catch {
            notice = "端末の登録解除をサーバーで確認できません。別の端末から失効してください。"
        }
    }

    private func forget() {
        session = nil
        audio.stop()
        images.removeAllObjects()
        state = Snapshot()
        committed = Snapshot()
        pending.removeAll()
        conflicts.removeAll()
        syncError = nil
        do { try Credentials.remove() } catch { notice = error.localizedDescription }
        do { try cache?.clear() } catch { notice = error.localizedDescription }
        #if os(iOS)
            for url in Self.sharedLinks { try? FileManager.default.removeItem(at: url) }
        #endif
    }

    #if os(iOS)
        static var sharedLinks: [URL] {
            let fm = FileManager.default
            guard let dir = fm.containerURL(forSecurityApplicationGroupIdentifier: "group.app.upamune.yomu"),
                let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.creationDateKey])
            else { return [] }
            return files.filter { $0.pathExtension == "yomu" }.sorted {
                let lhs = try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate
                let rhs = try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate
                return lhs ?? .distantPast < rhs ?? .distantPast
            }
        }
    #endif

    func update(_ article: Article, _ field: String, _ value: Change.Value) {
        enqueue([Change(target: article.id, field: field, value: value, base: article.version)])
    }

    func update(_ source: Source, _ field: String, _ value: Change.Value) {
        enqueue([Change(target: source.id, field: field, value: value, base: 0)])
    }

    func enqueue(_ edits: [Change]) {
        guard session != nil, let cache else { return }
        do {
            try cache.write(.pending, pending + edits)
            pending += edits
            state.apply(edits)
            Task { await sync() }
        } catch { notice = error.localizedDescription }
    }

    func resolve(_ conflict: Change, keepLocal: Bool) {
        guard let cache else { return }
        var next = pending
        if keepLocal {
            var edit = conflict
            edit.id = UUID().uuidString
            edit.base = state.articles.first(where: { $0.id == edit.target })?.version ?? 0
            next.append(edit)
        }
        let unresolved = conflicts.filter { $0.id != conflict.id }
        do {
            try cache.commit(state: nil, pending: next, conflicts: unresolved)
            pending = next
            conflicts = unresolved
            rebuild()
            Task { await sync() }
        } catch { notice = error.localizedDescription }
    }

    private func rebuild() {
        state = committed
        state.apply(pending)
        if let id = audio.item?.id {
            audio.receive(state.articles.first { $0.id == id })
        }
    }

    func sync() async {
        guard let cache, let owner = session?.deviceId else { return }
        guard !syncing else {
            repeatSync = true
            return
        }
        syncing = true
        defer {
            syncing = false
            if repeatSync {
                repeatSync = false
                Task { await sync() }
            }
        }
        do {
            let connection = try api
            var sent = Array(pending.prefix(API.batchLimit))
            var rejected = [Change]()
            // A rejected atomic batch may include a deleted article. Find a
            // committable prefix, then keep the isolated bad edit for review.
            while !sent.isEmpty {
                do {
                    rejected = try await connection.upload(sent)
                    break
                } catch let error as Problem where [400, 404, 409, 413, 422].contains(error.status ?? 0) {
                    guard sent.count > 1 else {
                        rejected = sent
                        break
                    }
                    sent = Array(sent.prefix(sent.count / 2))
                }
            }
            var confirmed = committed
            var changed = false
            var pages = 0
            while true {
                let delta = try await connection.changes(after: confirmed.cursor)
                guard owner == session?.deviceId else { return }
                let previous = pages == 0 && delta.reset ? 0 : confirmed.cursor
                if delta.reset || delta.cursor != confirmed.cursor || delta.settings != confirmed.settings {
                    confirmed.merge(delta)
                    changed = true
                }
                guard delta.more == true else { break }
                pages += 1
                guard delta.cursor > previous, pages < 64 else { throw Problem("同期の続きが取得できません") }
            }
            if changed || !sent.isEmpty {
                let next = Array(pending.dropFirst(sent.count))
                let unresolved = conflicts + rejected
                try cache.commit(state: changed ? confirmed : nil, pending: next, conflicts: unresolved)
                committed = confirmed
                pending = next
                conflicts = unresolved
                rebuild()
                if !pending.isEmpty { repeatSync = true }
            }
            syncError = nil
        } catch {
            guard owner == session?.deviceId, !Task.isCancelled else { return }
            if (error as? Problem)?.status == 401 {
                forget()
                notice = "この端末の認証が失効しました。もう一度登録してください。"
            } else {
                syncError = error.localizedDescription
            }
        }
    }

    func send(_ path: String, _ body: some Encodable & Sendable) async throws {
        let _: Empty = try await api.post(path, body)
        await sync()
    }

    func settings(_ body: some Encodable & Sendable) async throws {
        let _: Preferences = try await api.post("settings", body, method: "PUT")
        await sync()
    }

    func vamp(_ body: VampRequest) async throws {
        let _: Preferences = try await api.post("vamp", body, method: "PUT")
        await sync()
    }

    func revision(_ id: String, _ revision: Int?) async throws -> Article {
        if let current = self.article(id),
            revision == nil || revision == current.revision
        {
            return current
        }
        guard let encoded = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else {
            throw Problem("記事 ID が不正です。")
        }
        let suffix = revision.map { "?revision=\($0)" } ?? ""
        let article: Article = try await api.get("articles/\(encoded)\(suffix)")
        guard article.id == id, revision == nil || article.revision == revision else {
            throw Problem("この版の記事は見つかりませんでした。")
        }
        return article
    }
}
