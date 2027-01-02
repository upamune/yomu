import SwiftUI

struct PanelView: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let panel: Panel
    var inline = false

    var body: some View {
        @Bindable var library = library
        NavigationStack {
            content
                .navigationTitle(panel.id)
                #if os(iOS)
                    .navigationBarTitleDisplayMode(.inline)
                #endif
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("閉じる") { reader.panel = nil }.keyboardShortcut(.cancelAction)
                    }
                }
        }
        .formStyle(.grouped)
        #if os(macOS)
            .frame(minWidth: inline ? nil : 490, idealWidth: inline ? nil : 620, minHeight: inline ? nil : 450, idealHeight: inline ? nil : 620)
        #endif
        .alert("yomu", isPresented: Binding(get: { library.notice != nil }, set: { if !$0 { library.notice = nil } }))
        {
            Button("閉じる", role: .cancel) {}
        } message: {
            Text(library.notice ?? "")
        }
    }

    @ViewBuilder var content: some View {
        switch panel {
        case .notes: NotebookView()
        case .memos: if let article = reader.current { MemoPanel(article: article).id(article.id) }
        case .research: ResearchView()
        case .annotation(let article, let mark): AnnotationView(article: article, mark: mark)
        case .sidebar: Sidebar()
        case .subscribe(let url, let source, let feed, let from): SubscriptionView(url: url, source: source, feed: feed, from: from, podcasts: reader.shelf == .podcasts)
        case .sources: SourcesView()
        case .preferences: SettingsView(initial: library.state.settings)
        case .devices: DeviceList()
        case .briefing: BriefingView()
        case .conflicts: ConflictList()
        case .assessment: Assessment()
        case .palette: CommandPalette()
        case .feedback(let article): Feedback(article: article)
        case .keys: KeyGuide()
        case .chat(let discussion): Conversation(scope: discussion)
        case .tags(let article): TagForm(article: article)
        case .proposals: ProposalList()
        case .review(let proposal): ReviewProposal(proposal: proposal)
        }
    }
}

struct AsyncButton: View {
    @Environment(Library.self) private var library
    @State private var busy = false
    let title: String
    let icon: String?
    let action: @MainActor () async throws -> Void

    init(_ title: String, icon: String? = nil, action: @escaping @MainActor () async throws -> Void) {
        self.title = title
        self.icon = icon
        self.action = action
    }

    var body: some View {
        Button {
            busy = true
            Task {
                defer { busy = false }
                do { try await action() } catch { library.notice = error.localizedDescription }
            }
        } label: {
            HStack {
                if busy { ProgressView().controlSize(.small) }
                if let icon { Label(title, systemImage: icon) } else { Text(title) }
            }
        }.disabled(busy)
    }
}

struct TagForm: View {
    @Environment(Library.self) var library
    @Environment(\.dismiss) var dismiss
    let article: Article
    @State private var tags: String

    init(article: Article) {
        self.article = article
        _tags = State(initialValue: article.tags.joined(separator: ", "))
    }

    var body: some View {
        Form {
            Section(article.title) {
                TextField("カンマで区切ってタグを追加", text: $tags, axis: .vertical)
                Button("保存") {
                    let list = tags.split { ",、，".contains($0) }.map { String($0).trimmed }.filter { !$0.isEmpty }
                    guard Set(list).count <= 50, list.allSatisfy({ $0.utf16.count <= 100 }) else {
                        library.notice = "タグは 1 件 100 文字以内で、最大 50 件まで追加できます。"
                        return
                    }
                    library.update(article, "tags", .tags(Array(Set(list)).sorted()))
                    dismiss()
                }
            }
        }
    }
}

struct KeyGuide: View {
    var body: some View {
        Form {
            Section("キーボード") {
                LabeledContent("コマンド", value: "⌘ K")
                ForEach(ReaderCommand.all) { command in
                    LabeledContent(command.label, value: command.id)
                }
            }
        }
    }
}

struct ConflictList: View {
    @Environment(Library.self) var library
    var body: some View {
        Form {
            ForEach(library.conflicts) { op in
                let current = library.state.articles.first { $0.id == op.target }
                Section(current?.title ?? op.target) {
                    Text("\(op.field) ・ 端末の変更 \(String(describing:op.value))")
                    if let current {
                        Text(
                            "サーバー ・ \(current.read ? "既読" : "未読")　\(current.saved ? "保存済み" : "未保存")　スターと強調 \(current.manual)　\(current.tags.joined(separator:"、"))"
                        )
                        Button("端末の変更を適用") { library.resolve(op, keepLocal: true) }
                    }
                    Button("サーバーの内容を残す") { library.resolve(op, keepLocal: false) }
                }
            }
        }.overlay {
            if library.conflicts.isEmpty { ContentUnavailableView("競合はありません", systemImage: "checkmark.circle") }
        }
    }
}

private struct AnnotationView: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let article: Article
    @State var mark: Highlight
    @State private var labels = ""
    private var existing: Bool { article.highlights?.contains { $0.id == mark.id } == true }

    var body: some View {
        Form {
            Section(article.title) {
                if mark.translation != nil { Text("訳文").font(.caption).foregroundStyle(.secondary) }
                if existing { Text(mark.quote) }
                else {
                    Text("引用する箇所だけ残してください。").foregroundStyle(.secondary)
                    TextEditor(text: $mark.quote).frame(minHeight: 100)
                }
                TextField("注釈", text: $mark.note, axis: .vertical)
                TextField("タグをスペースで区切る", text: $labels)
            }
            Button("ハイライトを保存") {
                if !existing {
                    let text = mark.translation ?? article.paragraphs[mark.paragraph]
                    guard (mark.translation?.utf16.count ?? 0) <= 65_536 else {
                        library.notice = "訳文の段落が長すぎます。"
                        return
                    }
                    let range = (text as NSString).range(of: mark.quote)
                    guard range.location != NSNotFound, !mark.quote.trimmed.isEmpty, mark.quote.utf16.count <= 8000 else {
                        library.notice = "同じ段落から8,000文字以内で選んでください。"
                        return
                    }
                    mark.start = range.location
                }
                mark.tags = labels.split { $0.isWhitespace || $0 == "," || $0 == "、" }.map(String.init)
                guard mark.tags.count <= 24, mark.tags.allSatisfy({ $0.utf16.count <= 80 }), mark.note.utf16.count <= 4000 else {
                    library.notice = "注釈は4,000文字、タグは各80文字で24個までです。"
                    return
                }
                commit(.annotation(mark))
            }
            if existing { DestructiveActionButton("ハイライトを削除") { commit(.text(mark.id)) } }
        }.onAppear { labels = mark.tags.joined(separator: " ") }
    }

    private func commit(_ value: Change.Value) {
        library.update(article, "annotation", value)
        if library.notice == nil { reader.panel = nil }
    }
}

private struct NotebookView: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var query = ""
    @State private var tag = ""

    var body: some View {
        let rows = library.state.articles.filter { $0.highlights?.isEmpty == false }
        let tags = Set(rows.flatMap { $0.tags + ($0.highlights ?? []).flatMap(\.tags) }).sorted()
        Form {
            TextField("引用、注釈、記事名、タグで検索", text: $query)
            Picker("タグ", selection: $tag) {
                Text("すべて").tag("")
                ForEach(tags, id: \.self) { Text($0).tag($0) }
            }
            if rows.isEmpty { Text("記事の段落を長押ししてハイライトを追加できます。") }
            ForEach(rows) { article in
                ForEach(article.highlights ?? []) { h in
                    let names = article.tags + h.tags
                    let text = ([article.source, article.title, h.quote, h.note] + names).joined(separator: " ")
                    if (tag.isEmpty || names.contains(tag)) && (query.isEmpty || text.localizedCaseInsensitiveContains(query)) {
                        Section(article.title) {
                            if h.translation != nil { Text("訳文").font(.caption).foregroundStyle(.secondary) }
                            Button(h.quote) { Task { await reader.open(article.id, revision: h.revision, at: h.paragraph, mark: h) } }
                            if !h.note.isEmpty { Text(h.note) }
                            if !names.isEmpty { Text(names.map { "#" + $0 }.joined(separator: " ")).foregroundStyle(.secondary) }
                            Button("注釈とタグを編集") { reader.panel = .annotation(article, h) }
                        }
                    }
                }
            }
        }
    }
}

private struct ResearchView: View {
    @AppStorage("webSearch") private var webSearch = true
    @State private var provider = ""
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var question = ""
    @State private var refs: [Citation]?
    @State private var selected = Set<Citation>()
    @State private var answer: Message?
    @State private var busy = false

    var body: some View {
        @Bindable var reader = reader
        Form {
            TextField("ライブラリに質問", text: $question, axis: .vertical)
                .onChange(of: question) { refs = nil; answer = nil }
            if let answer {
                Text(answer.text).textSelection(.enabled)
                Citations(items: answer.citations)
                if let web = answer.web { WebSources(research: web) }
            } else if let refs {
                if refs.isEmpty { Text("本文に見つかりません。キーワードを変えてください。") }
                else {
                    WebSearchToggle(enabled: $webSearch)
                    Section("回答に使う箇所") {
                        ForEach(refs, id: \.self) { ref in
                            Toggle(isOn: Binding(get: { selected.contains(ref) }, set: { on in
                                if on { selected.insert(ref) } else { selected.remove(ref) }
                            })) {
                                Text(library.state.articles.first { $0.id == ref.articleId }?.title ?? "出典")
                                Text(ref.quote).font(.callout)
                            }
                        }
                    }
                    Picker("送信先", selection: $provider) {
                        Text("選んでください").tag("")
                        ForEach(library.state.settings.generalProviders, id: \.self) { Text(library.providerTitle($0, for: "library")).tag($0) }
                    }
                    Button("選んだ資料で質問") { submit() }.disabled(selected.isEmpty || !library.state.settings.generalProviders.contains(provider))
                }
            } else {
                Button("送信前に資料を探す") { submit() }.disabled(question.trimmed.isEmpty)
            }
            if busy { ProgressView() }
        }.disabled(busy)
            .onAppear { if provider.isEmpty { provider = library.preferred("library") } }
    }

    private struct Evidence: Decodable { let citations: [Citation] }
    private struct Request: Encodable { let provider, question: String; let web: Bool; let evidence: [Citation] }
    private func submit() {
        busy = true
        Task {
            defer { busy = false }
            do {
                if let refs {
                    let request = Request(provider: provider, question: question, web: webSearch, evidence: refs.filter(selected.contains))
                    let result: Message = try await library.api.post("chat", request)
                    answer = result
                    await library.sync()
                } else {
                    let data: Evidence = try await library.api.post("evidence", ["question": question])
                    refs = data.citations
                    selected = Set(data.citations)
                }
            } catch { library.notice = error.localizedDescription }
        }
    }
}
