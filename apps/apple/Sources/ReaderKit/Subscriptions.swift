import SwiftUI
import UniformTypeIdentifiers

struct SubscriptionView: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var feed: Bool
    @State private var busy = false
    @State private var advanced: Bool
    @State private var saveNote = ""
    @State private var url: String
    @State private var folder: String
    @State private var render: Bool
    @State private var catalog = false
    @State private var term = ""
    @State private var result: Discovery?
    @State private var chosen = ""
    @State private var examples: [String] = []
    @State private var preview: [LinkCandidate] = []
    private struct SaveLink: Encodable {
        let url: String
        let saveNote: String
        let shared: Bool
    }
    private let sharedLink: String?
    private let existing: Source?

    private let from: Article?

    init(url: String, source: Source?, feed: Bool, from: Article? = nil, podcasts: Bool = false) {
        _catalog = State(initialValue: podcasts && feed && url.isEmpty && source == nil && from == nil)
        sharedLink = !feed && !url.isEmpty && source == nil && from == nil ? url : nil
        self.from = from
        _feed = State(initialValue: source != nil || feed)
        _advanced = State(initialValue: source?.render ?? false)
        _url = State(initialValue: url)
        _folder = State(initialValue: source?.folder ?? "")
        _render = State(initialValue: source?.render ?? false)
        existing = source
    }

    private func tab(_ isFeed: Bool) -> some View {
        let active = isFeed == feed
        return Button { feed = isFeed } label: {
            Label(isFeed ? "購読" : "あとで読む", systemImage: isFeed ? "dot.radiowaves.left.and.right" : "bookmark")
                .font(.body.weight(.semibold))
                .foregroundStyle(active ? Ink.link : Ink.ink.opacity(0.65))
                .frame(maxWidth: .infinity, minHeight: 46)
                .contentShape(Rectangle())
                .overlay(alignment: .bottom) {
                    Rectangle().fill(active ? Ink.link : Ink.ink.opacity(0.14)).frame(height: active ? 2 : 1)
                }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
        .disabled(busy)
    }

    private var urlField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(feed ? "サイトまたはフィードの URL" : "記事の URL").font(.subheadline.weight(.semibold))
            HStack {
                Image(systemName: "link").foregroundStyle(.secondary)
                TextField(feed ? "サイトまたはフィードの URL" : "記事の URL", text: $url, prompt: Text("https://"))
                    .textFieldStyle(.plain)
                    .labelsHidden()
                    .autocorrectionDisabled()
                    #if os(iOS)
                        .textInputAutocapitalization(.never).keyboardType(.URL)
                    #endif
                    .onChange(of: url) { clear() }
                if !url.isEmpty {
                    Button("URL を消去", systemImage: "xmark") { url = "" }
                        .labelStyle(.iconOnly).buttonStyle(.plain).frame(minWidth: 32, minHeight: 40)
                }
            }
            .padding(.horizontal, 12).frame(minHeight: 48)
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.ink.opacity(0.25)))
        }.disabled(busy)
    }

    private var primaryAction: some View {
        Button {
            busy = true
            Task {
                defer { busy = false }
                do {
                    if feed {
                        try await discover()
                    } else {
                        let link = SaveLink(url: url.trimmed, saveNote: saveNote.trimmed, shared: url.trimmed == sharedLink)
                        let saved: Article = try await library.api.post("later", link)
                        await library.sync()
                        reader.filter(.saved)
                        reader.select(saved, openingShare: link.shared)
                    }
                } catch { library.notice = error.localizedDescription }
            }
        } label: {
            Text(busy ? "確認中…" : feed && catalog ? "Apple Podcasts で検索" : feed ? "フィードを探す" : "あとで読むに追加")
                .fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.borderedProminent).tint(Ink.link)
        .disabled(busy || (!feed && saveNote.utf16.count > 1000) || (feed && catalog ? term.trimmed.isEmpty || term.utf16.count > 100 : url.trimmed.link == nil || url.trimmed.utf16.count > (feed ? 4096 : 2048)))
    }

    private func discover() async throws {
        struct Request: Encodable {
            let url: String
            let render: Bool
            let fromArticleId: String?
        }
        clear()
        if catalog {
            let shows: Discovery = try await library.api.post("podcast-search", ["query": term.trimmed])
            result = shows
            chosen = shows.feeds.first?.url ?? ""
            return
        }
        let request = Request(url: url.trimmed, render: render, fromArticleId: from?.id)
        let discovery: Discovery = try await library.api.post("discover", request)
        guard url.trimmed == request.url, render == request.render else { return }
        result = discovery
        chosen = discovery.feeds.first?.url ?? ""
    }

    var body: some View {
        Form {
            Section {
                if let from {
                    Text("「\(from.title)」を選んだ購読先にまとめます。").foregroundStyle(.secondary)
                } else if existing == nil {
                    HStack(spacing: 0) { tab(false); tab(true) }
                }
                if existing == nil && feed && (from == nil || result?.feeds.isEmpty != false || catalog) {
                    Button(catalog ? "RSS の URL で購読" : "ポッドキャストを探す") {
                        clear()
                        catalog.toggle()
                    }.disabled(busy)
                }
                if feed && catalog {
                    TextField("番組名", text: $term).disabled(busy).onChange(of: term) { clear() }
                } else { urlField }
                if !feed {
                    TextField("保存メモ（任意）", text: $saveNote, axis: .vertical)
                        .lineLimit(2...5).disabled(busy)
                    if saveNote.utf16.count > 1000 { Text("保存メモは1,000文字以内で入力してください。").foregroundStyle(Ink.link) }
                }
                if !feed, let provider = library.state.settings.later?.provider, !provider.isEmpty {
                    Text("保存すると、\(library.providerLabel(library.state.settings.ai?.profile("laterSummary")?.provider ?? provider)) で要点と質問例を作ります。").font(.caption)
                }
                if feed && !catalog && !library.isLocalMac && (from == nil || result?.feeds.isEmpty != false || advanced) {
                    DisclosureGroup(render ? "詳細設定 · JavaScript オン" : "詳細設定", isExpanded: $advanced) {
                        Toggle("JavaScript で描画して検出", isOn: $render).onChange(of: render) { clear() }
                    }.disabled(busy)
                }
                if !feed || result == nil || (result?.feeds.isEmpty == true && result?.links.isEmpty == true) {
                    primaryAction
                }
            }
            if let existing {
                Section("これまでに取得した記事") {
                    ForEach(library.state.articles.filter { $0.sourceId == existing.id }.prefix(3)) { Text($0.title) }
                }
            }
            if feed, let result {
                if result.feeds.isEmpty && result.links.isEmpty {
                    Text("記事が見つかりませんでした。URL または描画方法を確認してください。")
                }
                if !result.feeds.isEmpty {
                    Section("フィードを選択") {
                        ForEach(Array(result.feeds.enumerated()), id: \.offset) { _, feed in
                            candidate(feed, active: chosen == feed.url) {
                                chosen = feed.url
                                examples.removeAll()
                            }
                        }
                    }
                }
                if !result.links.isEmpty {
                    Section("同じ種類の記事を 2 件選択（\(examples.count)/2）") {
                        ForEach(Array(result.links.enumerated()), id: \.offset) { _, link in
                            let active = examples.contains(link.url)
                            candidate(link, active: active) {
                                chosen = ""
                                if active {
                                    examples.removeAll { $0 == link.url }
                                } else if examples.count < 2 {
                                    examples.append(link.url)
                                }
                            }.disabled(!active && examples.count >= 2)
                        }
                    }
                }
                Section {
                    if examples.count == 2 {
                        AsyncButton("抽出結果を試し読み", icon: "doc.text.magnifyingglass") {
                            struct Result: Decodable { let links: [LinkCandidate] }
                            let request = Subscription(
                                url: url.trimmed, folder: folder.trimmed, render: render, examples: examples,
                                sourceId: nil)
                            let result: Result = try await library.api.post("preview", request)
                            if request.examples == examples && url.trimmed == request.url && request.render == render
                            {
                                preview = result.links
                            }
                        }
                        ForEach(Array(preview.prefix(6).enumerated()), id: \.offset) { _, row in
                            if let link = row.url.link { Link(row.title, destination: link) }
                        }
                    }
                    if existing == nil && (chosen != "" || examples.count == 2) {
                        TextField("フォルダ（任意）", text: $folder)
                    }
                    AsyncButton(existing == nil ? "購読する" : "設定を更新", icon: "plus.circle") {
                        let request = Subscription(
                            url: chosen.isEmpty ? url.trimmed : chosen, folder: folder.trimmed,
                            render: chosen.isEmpty && render, examples: chosen.isEmpty ? examples : nil,
                            sourceId: existing?.id, fromArticleId: from?.id)
                        let source: Source = try await library.api.post("subscribe", request)
                        await library.sync()
                        reader.filter(.source(source.id))
                        if let from, let joined = library.state.articles.first(where: { $0.id == from.id }) {
                            reader.select(joined)
                        }
                    }.disabled((chosen.isEmpty && examples.count != 2) || folder.utf16.count > 200)
                }
            }
        }.onChange(of: examples) { preview = [] }
        .task {
            guard from != nil, result == nil else { return }
            busy = true
            defer { busy = false }
            do { try await discover() } catch { library.notice = error.localizedDescription }
        }
    }
    private func clear() {
        preview = []
        result = nil
        chosen = ""
        examples.removeAll()
    }

    private func candidate(_ item: LinkCandidate, active: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack {
                Image(systemName: active ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(active ? Ink.link : .secondary)
                VStack(alignment: .leading) {
                    Text(item.title).multilineTextAlignment(.leading)
                    ForEach(Array((item.headlines ?? []).enumerated()), id: \.offset) { _, title in
                        Text(title).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }
                    Text(item.url).font(.caption).lineLimit(2).foregroundStyle(.secondary)
                }
            }.frame(minHeight: minimumTarget)
        }.buttonStyle(.plain)
    }
}

struct SourcesView: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var importing = false
    @State private var output: TextFile?

    var body: some View {
        Form {
            Button("購読を追加", systemImage: "plus") { reader.panel = .subscribe("") }
            Section("購読元") {
                ForEach(library.state.sources.filter { $0.single != true }) { source in
                    NavigationLink {
                        SourceForm(source: source)
                    } label: {
                        HStack {
                            SourceIcon(title: source.title, id: source.id, url: source.icon)
                            VStack(alignment: .leading) {
                                Text(source.title)
                                Text([source.folderNames.joined(separator: "・"), source.status].filter { !$0.isEmpty }.joined(separator: "・"))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            Section("OPML") {
                Button("ファイルを読み込む", systemImage: "square.and.arrow.down") { importing = true }
                AsyncButton("書き出す", icon: "square.and.arrow.up") {
                    output = TextFile(data: try await library.api.load("/v1/opml"))
                }
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            do {
                let file = try result.get()
                Task {
                    do {
                        let xml = try await BoundedInput.opml(file)
                        struct Result: Decodable { let count, failed: Int }
                        let result: Result = try await library.api.post("opml", ["xml": xml])
                        await library.sync()
                        library.notice = "購読を \(result.count) 件追加しました。失敗 \(result.failed) 件"
                    } catch { library.notice = error.localizedDescription }
                }
            } catch { library.notice = error.localizedDescription }
        }
        .fileExporter(
            isPresented: Binding(get: { output != nil }, set: { if !$0 { output = nil } }),
            document: output, contentType: .data, defaultFilename: "yomu.opml"
        ) { result in
            if case .failure(let error) = result { library.notice = error.localizedDescription }
        }
    }
}

struct TextFile: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private struct SourceForm: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @Environment(\.dismiss) var dismiss
    @State private var folder: String
    @State private var removing = false
    let source: Source

    init(source: Source) {
        self.source = source
        _folder = State(initialValue: source.folderNames.joined(separator: "\n"))
    }
    var body: some View {
        let current = library.state.sources.first { $0.id == source.id } ?? source
        Form {
            Section(current.title) {
                Text(current.url).font(.caption).textSelection(.enabled)
                let names = folder.components(separatedBy: .newlines).map { $0.trimmed }.filter { !$0.isEmpty }
                Text("フォルダ（1行に1つ）").font(.caption)
                TextEditor(text: $folder).frame(minHeight: 70)
                Button("フォルダを変更") { library.update(current, "folder", .tags(names)) }
                    .disabled(current.folderNames == names || names.count > 50 || names.contains { $0.utf16.count > 300 })
                Toggle(
                    "ミュート",
                    isOn: Binding(get: { current.muted }, set: { library.update(current, "sourceMuted", .flag($0)) }))
                Toggle(
                    "外部送信を禁止",
                    isOn: Binding(get: { current.blocked }, set: { library.update(current, "blocked", .flag($0)) }))
                if library.pending.contains(where: { $0.field == "blocked" && $0.target == source.id }) {
                    Text("同期が終わるまで、サーバーには以前の設定が適用されます。").foregroundStyle(Ink.danger)
                }
            }
            Section(current.status) {
                AsyncButton("新着を取得") { try await library.send("refresh", ["id": current.id]) }
                Button("抽出規則を再設定") { reader.panel = .subscribe(current.url, current) }
                Button("記事を表示") { reader.filter(.source(current.id)) }
            }
            Button("購読を解除", role: .destructive) { removing = true }
        }.confirmationDialog("購読を解除しますか？", isPresented: $removing) {
            Button("解除する", role: .destructive) {
                library.update(current, "unsubscribe", .flag(true))
                dismiss()
            }
        }
    }
}
