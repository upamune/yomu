import SwiftUI

struct PanelView: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let panel: Panel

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
            .frame(minWidth: 490, idealWidth: 620, minHeight: 450, idealHeight: 620)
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
        case .sidebar: Sidebar()
        case .subscribe(let url, let source): SubscriptionView(url: url, source: source)
        case .sources: SourcesView()
        case .preferences: SettingsView(initial: library.state.settings)
        case .devices: DeviceList()
        case .issue: IssueList()
        case .conflicts: ConflictList()
        case .assessment: Assessment()
        case .keys: KeyGuide()
        case .chat(let discussion): Conversation(scope: discussion)
        case .wiki: WikiList()
        case .note(let note): WikiEditor(note: note)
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
                LabeledContent("前後の記事", value: "K / J")
                LabeledContent("保存", value: "S")
                LabeledContent("スター", value: "F")
                LabeledContent("既読・未読", value: "M")
                LabeledContent("検索", value: "/")
                LabeledContent("ショートカット", value: "?")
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
                            "サーバー ・ \(current.read ? "既読" : "未読")　\(current.saved ? "保存済み" : "未保存")　印 \(current.manual)　\(current.tags.joined(separator:"、"))"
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
