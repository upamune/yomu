import SwiftUI

struct AIProfile: Codable, Sendable, Equatable, Identifiable {
    var id = ""
    var name = ""
    var provider: String
    var model = ""
    var isDecision: Bool { ["clef-2:cloud", "clef:cloud"].contains(model) }
}

struct AIConfig: Codable, Sendable, Equatable {
    var revision = 0
    var profiles: [AIProfile] = []
    var assignments: [String: String] = [:]

    func profile(_ usage: String) -> AIProfile? {
        profiles.first { $0.id == assignments[usage] }
    }
    func assigned(_ usage: String, to id: String?) -> AIConfig {
        var next = self
        next.assignments[usage] = id
        return next
    }
}

extension Preferences {
    func cached(_ rss: ReadingBrief?) -> ReadingBrief? {
        guard let p = ai?.profile("translation") else { return rss }
        return rss?.provider == p.provider && rss?.model == p.model ? rss : nil
    }
}

private struct AIUse: Identifiable {
    let id, title, icon: String
    init(_ id: String, _ title: String, _ icon: String) {
        self.id = id
        self.title = title
        self.icon = icon
    }
    static let automatic = [
        AIUse("selection", "記事の選別", "line.3.horizontal.decrease"),
        AIUse("rssSummary", "RSS の要約", "dot.radiowaves.left.and.right"),
        AIUse("rssTranslation", "RSS の翻訳", "translate"),
        AIUse("laterSummary", "あとで読むの要約", "bookmark"),
        AIUse("edition", "定時便の要約", "clock")
    ]
    static let manual = [
        AIUse("translation", "記事の翻訳", "book"),
        AIUse("article", "記事への質問", "bubble.left"),
        AIUse("library", "ライブラリへの質問", "books.vertical"),
        AIUse("wiki", "Wiki の編集", "square.and.pencil")
    ]
    var help: String {
        switch id {
        case "selection": "標準ではサーバー内で選別します。自動保存と関心の学習が有効な間、Clef は取得ごとに最大 12 件の見出し・抜粋・関心スコア・同じ話題の既読有無を Ollama Cloud に送ります。利用料が発生する場合があります。"
        case "edition": "選ぶと定時便の発行時に先頭の記事を送信して要約します。標準ではサーバーの設定に従います。"
        case "rssSummary", "rssTranslation": "「RSS の要約と翻訳」で有効にした配信元の新着記事に使います。"
        case "laterSummary": "「あとで読む」で要約を有効にすると、これから保存する記事に使います。"
        default: "この操作で最初に使うプロファイルを選びます。"
        }
    }
}

private extension AIConfig {
    func uses(_ id: String) -> [String] {
        (AIUse.automatic + AIUse.manual).filter { assignments[$0.id] == id }.map(\.title)
    }
}

struct AISettingsView: View {
    @Environment(Library.self) private var library
    @Environment(Reader.self) private var reader
    @State private var task: AIUse?
    @State private var draft: AIProfile?
    @State private var snapshot = AIConfig()
    @State private var busy = false
    @State private var error = ""
    private var providers: [String] { library.state.settings.providers }

    var body: some View {
        Form {
            group("自動処理", AIUse.automatic)
            group("読む・調べる", AIUse.manual)
            Section("プロファイル") {
                ForEach(snapshot.profiles) { p in
                    Button { draft = p } label: {
                        HStack {
                            profileLabel(p)
                            Spacer()
                            Text("\(snapshot.uses(p.id).count) 用途").foregroundStyle(.secondary)
                        }
                    }.buttonStyle(.plain)
                }
                addButton
            }
        }
        .navigationTitle("AI の設定")
        .formStyle(.grouped)
        .onChange(of: library.state.settings.ai, initial: true) {
            if task == nil && draft == nil { snapshot = library.state.settings.ai ?? AIConfig() }
        }
        .sheet(isPresented: Binding(
            get: { task != nil || draft != nil },
            set: { if !$0 { close() } }
        )) {
            NavigationStack {
                Form {
                    if let draft {
                        AIProfileEditor(initial: draft, config: snapshot, task: task, save: save)
                    } else if let task {
                        choices(task)
                    }
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                }
                .formStyle(.grouped)
                .navigationTitle(title)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("キャンセル") {
                            if task != nil && draft != nil { self.draft = nil; error = "" }
                            else { close() }
                        }
                    }
                }
            }
            .disabled(busy)
            .interactiveDismissDisabled(busy)
            .presentationDetents([.medium, .large])
            #if os(macOS)
            .frame(minWidth: 410, minHeight: 420)
            #endif
        }
    }
    private var title: String {
        if let draft { return draft.id.isEmpty ? "新しいプロファイル" : "プロファイルを編集" }
        return task?.title ?? ""
    }
    private func group(_ title: String, _ uses: [AIUse]) -> some View {
        Section(title) {
            ForEach(uses) { usage in
                Button { task = usage } label: {
                    HStack(spacing: 10) {
                        Image(systemName: usage.icon).frame(width: 20).foregroundStyle(.secondary)
                        Text(usage.title).layoutPriority(1)
                        Spacer(minLength: 4)
                        if let p = snapshot.profile(usage.id) {
                            VStack(alignment: .trailing, spacing: 3) {
                                Text(p.name)
                                Text(providers.contains(p.provider) ? p.model : "利用不可")
                                    .font(.caption).foregroundStyle(.secondary)
                            }.multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true)
                        } else {
                            Text("標準").foregroundStyle(.secondary)
                        }
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }
    }
    private func profileLabel(_ p: AIProfile) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(p.name)
            Text(library.providerLabel(p.provider) + " · " + p.model).font(.caption).foregroundStyle(.secondary)
        }
    }
    @ViewBuilder private var addButton: some View {
        if task?.id == "selection" {
            if providers.contains("ollama-cloud") {
                Button("Clef で選別する", systemImage: "plus") {
                    draft = AIProfile(name: "Clef 2", provider: "ollama-cloud", model: "clef-2:cloud")
                }
            } else { Text("サーバーで Ollama Cloud に接続すると Clef 2 を選べます。") }
        } else if let provider = providers.first {
            Button("新しいプロファイル", systemImage: "plus") { draft = AIProfile(provider: provider) }
        } else {
            Text("サーバーで AI プロバイダーを接続すると、プロファイルを作れます。")
        }
    }
    @ViewBuilder private func choices(_ usage: AIUse) -> some View {
        let selected = snapshot.profile(usage.id)
        Section {
            Button { save(snapshot.assigned(usage.id, to: nil)) } label: {
                HStack { Text("標準"); Spacer(); if selected == nil { Image(systemName: "checkmark") } }
            }
            ForEach(snapshot.profiles.filter { $0.isDecision == (usage.id == "selection") }) { p in
                Button { save(snapshot.assigned(usage.id, to: p.id)) } label: {
                    HStack { profileLabel(p); Spacer(); if selected?.id == p.id { Image(systemName: "checkmark") } }
                }.disabled(!providers.contains(p.provider))
            }
        } footer: {
            if usage.id == "selection" {
                Text(library.state.settings.enabled && (library.state.settings.later?.minimum ?? 0) > 0
                    ? "自動保存はオンです。" : "自動保存は停止中です。「あとで読む」と関心の学習を確認してください。")
            }
            Text(usage.help)
        }
        Section {
            addButton
            if var copy = selected {
                Button("現在の設定を複製して編集", systemImage: "plus.square.on.square") {
                    copy.id = ""
                    copy.name += " のコピー"
                    draft = copy
                }
            }
        }
    }
    private func close() {
        task = nil
        draft = nil
        error = ""
        snapshot = library.state.settings.ai ?? AIConfig()
    }

    private func save(_ value: AIConfig) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await library.settings(["ai": value])
                reader.translation = ReadingText()
                if reader.thread == nil { reader.provider = "" }
                close()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct AIProfileEditor: View {
    @Environment(Library.self) private var library
    @State private var draft: AIProfile
    @State private var deleting = false
    let config: AIConfig
    let task: AIUse?
    let save: (AIConfig) -> Void

    init(initial: AIProfile, config: AIConfig, task: AIUse?, save: @escaping (AIConfig) -> Void) {
        _draft = State(initialValue: initial)
        self.config = config
        self.task = task
        self.save = save
    }

    var body: some View {
        let providers = library.state.settings.providers
        let uses = config.uses(draft.id)
        let decision = task?.id == "selection" || config.profiles.contains { $0.id == draft.id && $0.isDecision }
        Section {
            TextField("名前", text: $draft.name)
            if decision {
                LabeledContent("プロバイダー", value: "Ollama Cloud")
                Picker("モデル", selection: $draft.model) {
                    Text("Clef 2").tag("clef-2:cloud")
                    Text("Clef").tag("clef:cloud")
                }
            } else {
                Picker("プロバイダー", selection: $draft.provider) {
                    ForEach(providers, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                }.onChange(of: draft.provider) { draft.model = "" }
                TextField("モデル ID", text: $draft.model)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
            }
        } footer: {
            if !decision {
                Text(draft.provider == "ollama-cloud"
                     ? "CLI 接続では登録済みのテキスト専用モデルを、:cloud などの末尾を含めて指定します。"
                     : "接続先で使えるモデル ID を入力してください。")
            }
        }
        if !uses.isEmpty { Text("変更先（\(uses.count) 用途）　" + uses.joined(separator: "、")) }
        Button(task == nil ? "保存" : "作成して選択") {
            var next = config
            var p = draft
            p.name = p.name.trimmed
            p.model = p.model.trimmed
            if let index = next.profiles.firstIndex(where: { $0.id == p.id }) { next.profiles[index] = p }
            else { p.id = UUID().uuidString; next.profiles.append(p) }
            if let task { next.assignments[task.id] = p.id }
            save(next)
        }.disabled(!providers.contains(draft.provider) || draft.model.trimmed.isEmpty || draft.name.trimmed.isEmpty)
        if !draft.id.isEmpty && uses.isEmpty {
            Button("プロファイルを削除", role: .destructive) { deleting = true }
                .confirmationDialog("プロファイルを削除", isPresented: $deleting) {
                    Button("削除", role: .destructive) {
                        var next = config
                        next.profiles.removeAll { $0.id == draft.id }
                        save(next)
                    }
                }
        }
    }
}
