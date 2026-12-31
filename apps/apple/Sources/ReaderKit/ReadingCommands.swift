import SwiftUI

private struct TranslationRequest: Encodable, Sendable {
    let action = "start"
    let provider, articleId: String
    let revision: Int
    let paragraph: Int?
    let model: String?
}

private struct FollowTranslation: Encodable, Sendable {
    let id, action: String
    let after: Int
}

private struct TranslationProgress: Decodable, Sendable {
    let id, status: String
    let start, done, total: Int
    let paragraphs: [String]
}

struct Translation: Decodable, Sendable {
    let start: Int
    let paragraphs: [String]
    let next: Int?
}

struct ReadingText {
    var mode = "1"
    var provider = ""
    var single: Int?
    var lines: [Int: String] = [:]
    var next: Int? = 0
    var request: UUID?
    var saved = false
    var interrupted = false
    mutating func usePrepared(_ rss: ReadingBrief?) {
        guard let rss, let text = rss.translation, let source = rss.provider,
            provider.isEmpty || provider == source, next != nil else { return }
        provider = source
        lines = Dictionary(uniqueKeysWithValues: text.enumerated().map { ($0.offset, $0.element) })
        next = nil
    }
    mutating func append(_ batch: Translation, single: Bool) {
        for (i, text) in batch.paragraphs.enumerated() { lines[batch.start + i] = text }
        if !single { next = batch.next }
    }
    func original(_ text: String, at index: Int) -> String {
        mode == "3" ? lines[index] ?? text : text
    }
    func secondLine(_ i: Int) -> String? { mode == "2" || single == i ? lines[i] : nil }
}

struct ReaderCommand: Identifiable {
    let id, label: String
    let shelf: Shelf?
    init(_ key: String, _ label: String, _ shelf: Shelf? = nil) {
        self.id = key
        self.label = label
        self.shelf = shelf
    }
    static let modes: [ReaderCommand] = [
        .init("1", "原文で読む"), .init("2", "原文と日本語を並べる"), .init("3", "日本語だけで読む"), .init("T", "この段落だけ翻訳"),
    ]
    static let jumps: [ReaderCommand] = [
        .init("G A", "すべての記事", .all), .init("G U", "未読", .unread), .init("G S", "あとで読む", .saved),
        .init("G E", "読了", .archive), .init("G D", "重複記事", .duplicates),
        .init("G P", "ピックアップ", .picks), .init("G F", "スター", .stars),
    ]
    static let all: [ReaderCommand] =
        [
            .init("/", "検索"), .init("?", "ショートカット"), .init("J", "次の記事"), .init("K", "前の記事"),
            .init("S", "あとで読む"), .init("M", "既読・未読"), .init("F", "スター"), .init("R", "スターと強調"),
            .init("L", "URL を追加"), .init("E", "読み終えて次へ"),
            .init("B", "記事のメモ"), .init("H", "ハイライトを追加"), .init("N", "ハイライト"), .init("Q", "ライブラリに質問"),
            .init("A", "段落について AI に質問"),
        ] + modes + jumps
}

extension Reader {
    func translate(_ key: String, more: Bool = false, at index: Int? = nil) {
        guard let a = pinned else { return }
        if key == "T", a.codeBlocks?[String(index ?? selectedParagraph ?? paragraph ?? 0)] != nil {
            library.notice = "コードは原文のまま表示します"
            return
        }
        if translation.saved { translation = ReadingText() }
        if key == "1" {
            translation.mode = key
            translation.single = nil
            return
        }
        if let current, current.revision == a.revision { translation.usePrepared(library.state.settings.cached(current.rss)) }
        if translation.provider.isEmpty { translation.provider = library.preferred("translation") }
        guard translation.next == nil || library.state.settings.providers.contains(translation.provider) else {
            library.notice = "翻訳には AI 接続先を設定してください。"
            return
        }
        let single = key == "T"
        let target = index ?? selectedParagraph ?? paragraph ?? 0
        let cached = translation.lines[target] != nil
        let hide = single && translation.single == target && cached
        translation.mode = single ? "1" : key
        translation.single = single && !hide ? target : nil
        guard translation.request == nil, let start = single ? target : translation.next,
            single ? !cached : (more || start == 0)
        else { return }
        let id = UUID()
        translation.request = id
        translation.interrupted = false
        let profile = library.state.settings.ai?.profile("translation")
        let input = TranslationRequest(
            provider: translation.provider, articleId: a.id, revision: a.revision,
            paragraph: single ? start : nil, model: profile?.model)
        Task {
            defer { if translation.request == id { translation.request = nil } }
            do {
                var page: TranslationProgress = try await library.api.post("translation-jobs", input)
                var allowRetry = more
                while translation.request == id {
                    translation.append(Translation(start: page.start, paragraphs: page.paragraphs,
                        next: page.status == "ready" ? nil : page.done), single: single)
                    if page.status == "ready" { return }
                    var action = "poll"
                    if page.status == "failed" || page.status == "paused" {
                        guard allowRetry else {
                            translation.interrupted = true
                            library.notice = "翻訳メニューから再開できます。"
                            return
                        }
                        action = page.status == "failed" ? "retry" : "resume"
                    }
                    allowRetry = false
                    guard translation.request == id else { return }
                    page = try await library.api.post("translation-jobs", FollowTranslation(id: page.id, action: action, after: page.done))
                }
            } catch {
                if translation.request == id { translation.interrupted = true; library.notice = error.localizedDescription }
            }
        }
    }

    func askHere(_ index: Int? = nil, selection: String? = nil, translated: Bool = false) {
        guard let a = pinned else { return }
        thread = nil
        guard let i = index ?? selectedParagraph, a.paragraphs.indices.contains(i) else {
            panel = .chat(Discussion(title: a.title, ids: [a.id], revision: a.revision))
            return
        }
        panel = .chat(
            Discussion(title: a.title, ids: [a.id], selection: selection ?? a.paragraphs[i], translated: translated, revision: a.revision, paragraph: i))
    }

    func runCommand(_ command: ReaderCommand) {
        panel = nil
        if let shelf = command.shelf {
            filter(shelf)
            return
        }
        switch command.id {
        case "1", "2", "3", "T": translate(command.id)
        case "B": if current != nil { panel = .memos }
        case "H": highlight()
        case "N": panel = .notes
        case "Q": panel = .research
        case "A": askHere()
        case "R": if let current { panel = .feedback(current) }
        default: if let first = command.id.lowercased().first { perform(first) }
        }
    }

    func receive(_ key: String) -> Bool {
        if jumping {
            jumping = false
            if let action = ReaderCommand.jumps.first(where: { $0.id == "G " + key }) { runCommand(action) }
            return true
        }
        if key == "G" {
            jumping = true
            jumpTask?.cancel()
            jumpTask = Task {
                do { try await Task.sleep(for: .milliseconds(1400)) } catch { return }
                jumping = false
            }
            return true
        }
        guard let action = ReaderCommand.all.first(where: { $0.id == key }) else { return false }
        runCommand(action)
        return true
    }
}

struct TranslationMenu: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    var body: some View {
        let state = reader.translation
        Menu {
            ForEach(ReaderCommand.modes) { item in
                let selected = state.single != nil ? item.id == "T" : state.mode == item.id
                let title = selected && item.id == "T" ? "段落の訳を隠す" : item.label
                Button {
                    reader.translate(item.id)
                } label: {
                    Label(shortcuts ? title + "　" + item.id : title, systemImage: selected ? "checkmark" : "circle")
                }.accessibilityIdentifier("readMode." + item.id)
            }
            if state.interrupted {
                Button("翻訳を再開") { reader.translate(state.single == nil ? state.mode : "T", more: true, at: state.single) }
            } else if state.request != nil, let total = reader.pinned?.paragraphs.count {
                Text("翻訳中　\(state.next ?? 0) / \(total)")
            }
        } label: {
            if state.request != nil {
                ProgressView().controlSize(.small).frame(minWidth: minimumTarget, minHeight: minimumTarget)
            } else {
                Image(systemName: "translate").frame(minWidth: minimumTarget, minHeight: minimumTarget)
                    .foregroundStyle(state.mode == "1" && state.single == nil ? Ink.ink : Ink.link)
            }
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("翻訳と本文の表示").accessibilityIdentifier("reading.translation")
    }
}

struct CommandPalette: View {
    @Environment(Reader.self) var reader
    @State private var query = ""
    @State private var index = 0
    @FocusState private var focused: Bool
    private var matches: [ReaderCommand] {
        let text = query.replacingOccurrences(of: " ", with: "")
        return ReaderCommand.all.filter { row in
            text.isEmpty
                || (row.id.replacingOccurrences(of: " ", with: "") + row.label).localizedCaseInsensitiveContains(text)
        }
    }
    var body: some View {
        let rows = matches
        VStack {
            TextField("操作名やキーで検索", text: $query)
                .textFieldStyle(.roundedBorder).focused($focused)
                .onSubmit { if rows.indices.contains(index) { reader.runCommand(rows[index]) } }
                .onChange(of: query) { index = 0 }
                .onKeyPress(keys: [.upArrow, .downArrow]) { key in
                    guard !rows.isEmpty else { return .ignored }
                    index = (index + (key.key == .upArrow ? -1 : 1) + rows.count) % rows.count
                    return .handled
                }
            ScrollViewReader { proxy in
                ScrollView {
                    if rows.isEmpty { Text("一致する操作がありません").foregroundStyle(Ink.dim) }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        Button {
                            reader.runCommand(row)
                        } label: {
                            HStack {
                                Text(row.label)
                                Spacer()
                                Text(row.id).font(.callout.monospaced()).foregroundStyle(Ink.dim)
                            }.padding(Space.md).contentShape(Rectangle())
                        }.buttonStyle(.plain).background(
                            i == index ? Ink.focus : .clear, in: .rect(cornerRadius: Radius.control)
                        ).id(i)
                    }
                }.onChange(of: index) { _, next in proxy.scrollTo(next) }
            }
        }.padding().onAppear { focused = true }
    }
}
