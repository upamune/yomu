import SwiftUI

struct Conversation: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var selected: Set<String>
    @State private var carried: Set<String> = []
    @State private var sending = false
    @State private var excerpt: String
    let scope: Discussion

    init(scope: Discussion) {
        self.scope = scope
        _selected = State(initialValue: Set(scope.ids))
        _excerpt = State(initialValue: scope.selection ?? "")
    }

    private var messages: [Message] { library.state.messages.filter { $0.thread == reader.thread } }
    private var threads: [Message] {
        var seen = Set<String>()
        return library.state.messages.filter { $0.role == "user" && seen.insert($0.thread).inserted }.reversed()
    }
    private var usage: String { scope.revision == nil ? "library" : "article" }
    private var providers: [String] { library.state.settings.generalProviders }
    private var historyOnly: Bool { scope.ids.isEmpty && scope.issueId == nil && scope.pageId == nil }

    var body: some View {
        @Bindable var reader = reader
        Form {
            Section {
                Picker("会話", selection: $reader.thread) {
                    Text("新しい会話").tag(nil as String?)
                    ForEach(threads) { Text(String($0.text.prefix(32))).tag(Optional($0.thread)) }
                }.onChange(of: reader.thread) { carried.removeAll() }
                if !historyOnly {
                    Picker("接続先", selection: $reader.provider) {
                        Text("選択してください").tag("")
                        ForEach(providers, id: \.self) { Text(library.providerTitle($0, for: usage)).tag($0) }
                    }.onChange(of: reader.provider) { carried.removeAll() }
                    if providers.isEmpty { Text("サーバーに AI 接続先が設定されていません。").foregroundStyle(.secondary) }
                }
            }
            if !historyOnly { sources }
            if !messages.isEmpty {
                Section("会話履歴") {
                    ForEach(messages) { item in
                        VStack(alignment: .leading, spacing: Space.sm) {
                            HStack {
                                Text(item.role == "user" ? "自分" : library.providerLabel(item.provider)).font(.caption).foregroundStyle(
                                    .secondary)
                                Spacer()
                                if !historyOnly {
                                    Toggle("引き継ぐ", isOn: include(item.id, in: $carried))
                                        .disabled(!carried.contains(item.id) && carried.count >= 8)
                                }
                            }
                            Text(item.text).textSelection(.enabled).lineSpacing(4)
                            if item.role != "user" && !item.citations.isEmpty {
                                Citations(items: item.citations)
                                Button("回答を Wiki に追加") {
                                    reader.panel = .note(
                                        Note(title: scope.title, markdown: item.text, citations: item.citations))
                                }
                            }
                        }
                    }
                }
            }
            if historyOnly {
                Text("記事・定時便・Wiki から質問を開くと、この会話を続けられます。").foregroundStyle(.secondary)
            } else {
                Section("質問") {
                    Button(shortcuts ? "ライブラリ全体から探す　Q" : "ライブラリ全体から探す") { reader.panel = .research }
                    TextField("資料について質問する", text: $reader.question, axis: .vertical).lineLimit(2...8)
                    Text(library.isLocalMac && reader.provider == "ollama"
                        ? "選んだ資料と履歴 \(carried.count) 件をこの Mac で処理します。"
                        : "選んだ資料と履歴 \(carried.count) 件を指定先へ送ります。従量料金がかかる場合があります。"
                    ).font(.caption).foregroundStyle(.secondary)
                    AsyncButton(
                        reader.provider.isEmpty ? "接続先を選択してください" : "\(library.providerLabel(reader.provider)) に質問",
                        icon: "arrow.up.circle.fill"
                    ) {
                        try await ask()
                    }.disabled(!canSend)
                }
            }
        }.disabled(sending)
            .onAppear {
                if reader.thread == nil || reader.provider.isEmpty { reader.provider = library.preferred(usage) }
            }
    }

    private var canSend: Bool {
        let question = reader.question.trimmed
        return !question.isEmpty && question.utf16.count <= 6000 && providers.contains(reader.provider)
            && (!selected.isEmpty || scope.pageId != nil || scope.issueId != nil)
            && (scope.selection == nil
                || (!excerpt.isEmpty && excerpt.utf16.count <= 8000 && scope.selection?.contains(excerpt) == true))
    }

    @ViewBuilder private var sources: some View {
        Section(scope.title) {
            if scope.ids.count > 1 {
                DisclosureGroup("送信する記事（\(selected.count) 件）") {
                    ForEach(scope.ids, id: \.self) { id in
                        if let article = library.state.articles.first(where: { $0.id == id }) {
                            Toggle(article.title, isOn: include(id, in: $selected))
                        }
                    }
                }
            }
            if let selection = scope.selection {
                Text("引用する範囲").font(.caption)
                TextField("本文の一部", text: $excerpt, axis: .vertical).lineLimit(1...8)
                if !selection.contains(excerpt) || excerpt.isEmpty || excerpt.utf16.count > 8000 {
                    Text("本文と一致する連続した範囲を 8,000 字以内で指定してください。").foregroundStyle(Ink.danger)
                }
            }
        }
    }

    private func include(_ id: String, in values: Binding<Set<String>>) -> Binding<Bool> {
        Binding(
            get: { values.wrappedValue.contains(id) },
            set: { value in
                if value { values.wrappedValue.insert(id) } else { values.wrappedValue.remove(id) }
            })
    }

    private func ask() async throws {
        sending = true
        defer { sending = false }
        let request = Question(
            usage: usage,
            provider: reader.provider, question: reader.question.trimmed, thread: reader.thread,
            articleIds: scope.ids.filter { selected.contains($0) }, selection: scope.selection == nil ? nil : excerpt,
            revision: scope.revision, pageId: scope.pageId, issueId: scope.issueId, history: Array(carried),
            paragraph: scope.paragraph)
        do {
            let answer: Message = try await library.api.post("chat", request)
            reader.thread = answer.thread
            reader.question = ""
            carried.removeAll()
            await library.sync()
        } catch {
            await library.sync()
            throw error
        }
    }
}

struct Citations: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let items: [Citation]
    var body: some View {
        ForEach(Array(items.enumerated()), id: \.offset) { offset, citation in
            let article = library.state.articles.first { $0.id == citation.articleId }
            Button {
                Task { await reader.open(citation.articleId, revision: citation.revision, at: citation.paragraph) }
            } label: {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("[\(offset + 1)] \(article?.title ?? "出典")").font(.subheadline.weight(.medium))
                    Text("第 \(citation.revision) 版・段落 \(citation.paragraph + 1)　\(citation.quote)")
                        .lineLimit(3).font(.caption).foregroundStyle(.secondary)
                }.multilineTextAlignment(.leading).frame(minHeight: minimumTarget)
            }.buttonStyle(.plain)
        }
    }
}

struct IssueList: View {
    @Environment(Library.self) var library
    var body: some View {
        List(library.state.issues) { issue in
            NavigationLink {
                IssueDetail(issue: issue)
            } label: {
                VStack(alignment: .leading, spacing: Space.tight) {
                    Text(issue.title).font(.headline)
                    Text(
                        "\(Date(timeIntervalSince1970:Double(issue.at)/1000).formatted())  ・  \(issue.items.count) 件"
                    )
                    .font(.caption).foregroundStyle(.secondary)
                    if !issue.summary.isEmpty { Text(issue.summary).lineLimit(2) }
                }
            }
        }.overlay {
            if library.state.issues.isEmpty {
                ContentUnavailableView(
                    "まだ便が届いていません", systemImage: "newspaper", description: Text("設定と配信で受け取り時刻を変更できます。"))
            }
        }
    }
}

private struct IssueDetail: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let issue: Issue
    var body: some View {
        Form {
            Section(issue.title) {
                if !issue.summary.isEmpty { Text(issue.summary).lineSpacing(5).textSelection(.enabled) }
                Button("この号に質問") { reader.panel = .chat(Discussion(title: issue.title, issueId: issue.id)) }
                AsyncButton("Wiki に追加") {
                    var references: [Citation] = []
                    for item in issue.items.prefix(300) {
                        if let citation = try await library.revision(item.articleId, item.revision).cite(0) {
                            references.append(citation)
                        }
                    }
                    let headlines = issue.items.map { "- " + $0.title }.joined(separator: "\n")
                    reader.panel = .note(
                        Note(title: issue.title, markdown: issue.summary + "\n\n" + headlines, citations: references))
                }
            }
            Section("目次") {
                ForEach(issue.items, id: \.articleId) { item in
                    Button(item.title) { Task { await reader.open(item.articleId, revision: item.revision) } }
                }
            }
        }.navigationTitle("定時便")
    }
}
