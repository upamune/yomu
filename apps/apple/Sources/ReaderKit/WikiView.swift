import SwiftUI

struct WikiList: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var query = ""
    @State private var export: MarkdownFolder?
    var body: some View {
        List {
            Button("新しいページ", systemImage: "square.and.pencil") { reader.panel = .note(Note()) }
            Button("変更案（\(library.state.proposals.count)）", systemImage: "text.badge.checkmark") {
                reader.panel = .proposals
            }
            AsyncButton("Markdown を書き出す", icon: "square.and.arrow.up") {
                let bundle: FileExport = try await library.api.get("export")
                export = try MarkdownFolder(files: bundle.files)
            }
            #if os(macOS)
                NavigationLink("フォルダの編集を取り込む") { LocalEdits() }
            #endif
            NavigationLink("孤立ページ・参照切れを調べる") { WikiAudit() }
            Section("ページ") {
                ForEach(
                    library.state.pages.filter { page in
                        query.isEmpty || page.title.localizedCaseInsensitiveContains(query)
                            || page.markdown.localizedCaseInsensitiveContains(query)
                    }
                ) { page in
                    NavigationLink {
                        PageView(pageID: page.id)
                    } label: {
                        VStack(alignment: .leading) {
                            Text(page.title).font(.headline)
                            Text(page.markdown).lineLimit(2).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .searchable(text: $query, prompt: "Wiki を検索")
        .fileExporter(
            isPresented: Binding(get: { export != nil }, set: { if !$0 { export = nil } }),
            document: export, contentType: .folder, defaultFilename: "yomu-\(Int(Date().timeIntervalSince1970))"
        ) { result in
            if case .failure(let error) = result { library.notice = error.localizedDescription }
        }
    }
}

private struct PageView: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var undoing = false
    let pageID: String
    var body: some View {
        if let page = library.state.pages.first(where: { $0.id == pageID }) {
            Form {
                Section("第 \(page.version) 版") {
                    Text(page.markdown).textSelection(.enabled).lineSpacing(6)
                    Button("編集") {
                        reader.panel = .note(
                            Note(title: page.title, markdown: page.markdown, citations: page.citations, page: page))
                    }
                    Button("このページに質問") { reader.panel = .chat(Discussion(title: page.title, pageId: page.id)) }
                    Button("直前の変更を取り消す…") { undoing = true }
                }
                Section("出典") { Citations(items: page.citations) }
                Section("関連ページ") {
                    ForEach(
                        library.state.pages.filter {
                            page.markdown.localizedCaseInsensitiveContains("[[\($0.title)]]")
                        }
                    ) { target in
                        NavigationLink(target.title) { PageView(pageID: target.id) }
                    }
                }
                Section("リンク元") {
                    ForEach(library.state.pages.filter { page.backlinks.contains($0.id) }) { target in
                        NavigationLink(target.title) { PageView(pageID: target.id) }
                    }
                }
            }.navigationTitle(page.title)
                .confirmationDialog("直前の内容に戻す変更を新しい版として記録します。", isPresented: $undoing, titleVisibility: .visible) {
                    Button("変更を取り消す", role: .destructive) {
                        struct Undo: Encodable {
                            let pageId: String
                            let base: Int
                        }
                        Task {
                            do { try await library.send("undo", Undo(pageId: page.id, base: page.version)) } catch {
                                library.notice = error.localizedDescription
                            }
                        }
                    }
                }
        } else {
            ContentUnavailableView("ページがありません", systemImage: "book.closed")
        }
    }
}

struct WikiEditor: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var draft: Note
    @State private var destination = ""
    @State private var provider = ""
    private let editing: Bool

    init(note: Note) {
        _draft = State(initialValue: note)
        editing = note.page != nil
    }

    var body: some View {
        Form {
            if !editing {
                Picker("追加先", selection: $destination) {
                    Text("新しいページ").tag("")
                    ForEach(library.state.pages) { Text($0.title).tag($0.id) }
                }.onChange(of: destination) { _, id in
                    // Freeze the base version as soon as a target is selected.
                    draft.page = library.state.pages.first { $0.id == id }
                }
            }
            if let page = draft.page, !editing {
                Section("\(page.title) ・ 第 \(page.version) 版に追記") {
                    Text(page.markdown).lineLimit(6).foregroundStyle(.secondary)
                }
            } else {
                TextField("ページ名", text: $draft.title)
            }
            Section {
                TextEditor(text: $draft.markdown).frame(minHeight: 180)
                    .font(.body.monospaced()).autocorrectionDisabled()
            } header: {
                Text("Markdown")
            } footer: {
                Text("[[ページ名]] で Wiki 内のページを結びます。")
            }
            Section("出典") {
                ForEach(Array(draft.citations.enumerated()), id: \.offset) { index, citation in
                    HStack {
                        Text(citation.quote).lineLimit(3)
                        Spacer()
                        IconButton("引用を外す", "minus.circle") { draft.citations.remove(at: index) }
                    }
                }
            }
            AsyncButton("変更案を確認", icon: "doc.text.magnifyingglass") {
                let append = !editing && draft.page != nil
                let refs = (append ? draft.page?.citations ?? [] : []) + draft.citations
                var seen = Set<Citation>()
                let patch = Patch(
                    title: append ? draft.page?.title ?? "" : draft.title.trimmed,
                    markdown: append ? (draft.page?.markdown ?? "") + "\n\n" + draft.markdown : draft.markdown,
                    base: draft.page?.version ?? 0, citations: refs.filter { seen.insert($0).inserted },
                    pageId: draft.page?.id)
                guard patch.title.utf16.count <= 150, !patch.title.contains(where: { "/\\:\n\r".contains($0) }) else {
                    throw Problem("ページ名は /、\\、:、改行を除く 150 文字以内にしてください。")
                }
                let proposal: Proposal = try await library.api.post("wiki", patch)
                await library.sync()
                reader.panel = .review(proposal)
            }.disabled((draft.page == nil && draft.title.trimmed.isEmpty) || draft.markdown.trimmed.isEmpty)
            if !editing && !draft.citations.isEmpty && !library.state.settings.providers.isEmpty {
                Section("AI で統合案を作成") {
                    Picker("接続先", selection: $provider) {
                        Text("選択してください").tag("")
                        ForEach(library.state.settings.providers, id: \.self) { Text(library.providerTitle($0, for: "wiki")).tag($0) }
                    }.onAppear { if provider.isEmpty { provider = library.preferred("wiki") } }
                    let ids = Set(draft.citations.map(\.articleId))
                    Text("現在の記事 \(ids.count) 件と既存ページを送信します。手入力した下書きは含みません。従量料金がかかる場合があります。")
                        .font(.caption).foregroundStyle(.secondary)
                    AsyncButton("資料を送信して変更案を作成") {
                        struct Request: Encodable {
                            let title: String
                            let pageId: String?
                            let articleIds: [String]
                            let provider: String
                        }
                        let request = Request(
                            title: draft.page?.title ?? draft.title, pageId: draft.page?.id, articleIds: ids.sorted(),
                            provider: provider)
                        let proposal: Proposal = try await library.api.post("wiki/generate", request)
                        await library.sync()
                        reader.panel = .review(proposal)
                    }.disabled(
                        provider.isEmpty || ids.count > 50 || (draft.page == nil && draft.title.trimmed.isEmpty))
                }
            }
        }
    }
}

struct ProposalList: View {
    @Environment(Library.self) var library
    var body: some View {
        List(library.state.proposals) { proposal in
            NavigationLink {
                ReviewProposal(proposal: proposal)
            } label: {
                VStack(alignment: .leading) {
                    Text(proposal.title).font(.headline)
                    Text(proposal.after).lineLimit(2).foregroundStyle(.secondary)
                }
            }
        }.overlay {
            if library.state.proposals.isEmpty {
                ContentUnavailableView("確認待ちの変更はありません", systemImage: "checkmark.circle")
            }
        }
    }
}

struct ReviewProposal: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var busy = false
    let proposal: Proposal
    var body: some View {
        Form {
            Section(proposal.title) {
                ForEach(Array(proposal.warnings.enumerated()), id: \.offset) { _, warning in
                    Label(warning, systemImage: "exclamationmark.triangle").foregroundStyle(Ink.danger)
                }
                if !proposal.before.isEmpty {
                    Text("変更前").font(.caption)
                    Text(proposal.before).textSelection(.enabled).foregroundStyle(.secondary)
                }
                Text("変更後").font(.caption)
                Text(proposal.after).textSelection(.enabled)
            }
            if !proposal.citations.isEmpty {
                Section("出典") { Citations(items: proposal.citations) }
            }
            Section {
                AsyncButton("承認して反映", icon: "checkmark") { try await resolve(true) }
                AsyncButton("破棄", icon: "trash") { try await resolve(false) }
            }.disabled(busy)
        }.navigationTitle("変更案を確認")
    }

    private func resolve(_ accept: Bool) async throws {
        struct Decision: Encodable {
            let id: String
            let accept: Bool
        }
        busy = true
        defer { busy = false }
        try await library.send("approve", Decision(id: proposal.id, accept: accept))
        reader.panel = nil
    }
}

private struct WikiAudit: View {
    struct Report: Decodable {
        struct Row: Decodable, Identifiable {
            let id: String
            let orphan: Bool
            let missing: [String]
            let invalid: [Citation]
        }
        let pages: [Row]
    }
    @Environment(Library.self) var library
    @State private var report: Report?
    var body: some View {
        List {
            if let report {
                let rows = report.pages.filter { $0.orphan || !$0.missing.isEmpty || !$0.invalid.isEmpty }
                if rows.isEmpty { Text("問題は見つかりませんでした。") }
                ForEach(rows) { row in
                    NavigationLink {
                        PageView(pageID: row.id)
                    } label: {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            Text(library.state.pages.first { $0.id == row.id }?.title ?? row.id).font(.headline)
                            if row.orphan { Text("関連ページがありません") }
                            if !row.missing.isEmpty { Text("リンク切れ　" + row.missing.joined(separator: "、")) }
                            if !row.invalid.isEmpty { Text("無効な出典　\(row.invalid.count) 件") }
                        }
                    }
                }
            } else {
                ProgressView()
            }
        }.task {
            do { report = try await library.api.get("wiki/audit") } catch {
                library.notice = error.localizedDescription
            }
        }
    }
}
