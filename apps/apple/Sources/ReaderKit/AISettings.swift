import SwiftUI

struct AIProfile: Codable, Sendable, Equatable, Identifiable {
    var id = ""
    var name = ""
    var provider: String
    var model = ""
    var reasoning: String?
    var isDecision: Bool { ["clef-2:cloud", "clef:cloud"].contains(model) }
}

struct AIConfig: Codable, Sendable, Equatable {
    var revision = 0
    var profiles: [AIProfile] = []
    var assignments: [String: String] = [:]

    func profile(_ usage: String) -> AIProfile? {
        let fallback = usage == "selection" || usage == "edition" ? nil : assignments["default"]
        let id = assignments[usage] ?? fallback
        return profiles.first { $0.id == id }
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
        return rss?.provider == p.provider && rss?.model == p.model && rss?.reasoning == p.reasoning ? rss : nil
    }
}

private let translationTasks = ["translation", "rssTranslation"]
private let reasoningLabels = ["none":"オフ（none）", "low":"低", "high":"高", "max":"最大"]

private struct AIUse: Identifiable {
    let id, title, icon: String
    init(_ id: String, _ title: String, _ icon: String) {
        self.id = id
        self.title = title
        self.icon = icon
    }
    static let standard = [AIUse("default", "デフォルト", "square.3.layers.3d")]
    static let rss = [
        AIUse("rssSummary", "RSS の要約", "dot.radiowaves.left.and.right"),
        AIUse("rssTranslation", "RSS の翻訳", "translate")
    ]
    static let later = [
        AIUse("selection", "記事の選別", "line.3.horizontal.decrease"),
        AIUse("laterSummary", "あとで読むの要約", "bookmark")
    ]
    static let edition = [
        AIUse("edition", "朝のブリーフィング", "clock")
    ]
    static let manual = [
        AIUse("translation", "記事の翻訳", "book"),
        AIUse("article", "記事への質問", "sparkles"),
        AIUse("library", "ライブラリへの質問", "books.vertical"),
    ]
    var help: String {
        switch id {
        case "default": "個別に指定していない翻訳・質問 と、有効にした RSS・保存時の要約に使います。選別と朝のブリーフィングには適用しません。"
        case "selection": "デフォルトではサーバー内で選別します。自動保存と関心の学習が有効な間、Clef は取得ごとに最大 12 件の見出し・抜粋・関心スコア・同じ話題の既読有無を Ollama Cloud に送ります。利用料が発生する場合があります。"
        case "edition": "選ぶと朝のブリーフィングの発行時に記事を送信して、話題ごとの見出しと要約を作ります。デフォルトではサーバーの設定に従います。"
        case "rssSummary", "rssTranslation": "「要約と翻訳の自動生成」で有効にした配信元の新着記事に使います。"
        case "laterSummary": "「自動保存と要約」で要約を有効にすると、これから保存する記事に使います。"
        default: "この操作で最初に使うプロファイルを選びます。"
        }
    }
}

private extension AIConfig {
    func uses(_ id: String) -> [String] {
        let tasks = AIUse.standard + AIUse.manual + AIUse.rss + AIUse.later + AIUse.edition
        return tasks.filter { assignments[$0.id] == id }.map(\.title)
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
            Section {
                rows(AIUse.standard)
                if providers.isEmpty {
                    Text("接続先がありません。この画面で vamp に接続するか、サーバーで別の接続先を有効にしてください。")
                } else if snapshot.assignments["default"] == nil {
                    Picker("この端末のデフォルト", selection: Binding(
                        get: { library.preferredProvider },
                        set: { provider in
                            library.chooseProvider(provider)
                            reader.translation = ReadingText()
                        }
                    )) {
                        if library.preferredProvider.isEmpty { Text("選んでください").tag("") }
                        ForEach(library.state.settings.generalProviders, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                    }
                }
            }
            Section("読む・調べる") {
                rows(AIUse.manual)
            }
            Section("RSS") {
                let rss = library.state.settings.rss ?? RssOptions()
                NavigationLink {
                    RssPreferences(initial: rss)
                } label: {
                    automation("要約と翻訳の自動生成", rss.provider.isEmpty ? "オフ" :
                        "フォルダ \(rss.folders.count) ・ フィード \(rss.feeds.count)")
                }
                rows(AIUse.rss)
            }
            Section("あとで読む") {
                let later = library.state.settings.later ?? LaterOptions()
                let threshold = library.state.settings.enabled && later.minimum > 0 ? "\(later.minimum) 点以上" : "手動"
                NavigationLink {
                    LaterPreferences(options: later)
                } label: {
                    automation("自動保存と要約", threshold + (later.provider.isEmpty ? " ・ 要約オフ" : " ・ 要約オン"))
                }
                rows(AIUse.later)
            }
            Section("朝のブリーフィング") { rows(AIUse.edition) }
            Section("vamp（推論サーバー）") {
                NavigationLink {
                    VampSettingsView()
                } label: {
                    automation("接続とモデル", vampStatus)
                }
            }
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
    private func automation(_ title: String, _ status: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Label(title, systemImage: "slider.horizontal.3")
            Text(status).font(.caption).foregroundStyle(.secondary)
        }
    }
    private var vampStatus: String {
        let host = library.state.settings.vampBaseUrl ?? ""
        guard !host.isEmpty else { return "未接続" }
        let count = library.state.settings.models?["vamp"]?.count ?? 0
        return "接続済み ・ モデル \(count)"
    }
    private func standard(_ usage: AIUse) -> String {
        switch usage.id {
        case "selection": return "サーバー内で選別"
        case "edition": return "サーバーの設定"
        case "laterSummary": return library.providerLabel(library.state.settings.later?.provider ?? "")
        case "rssSummary", "rssTranslation": return library.providerLabel(library.state.settings.rss?.provider ?? "")
        default: return ""
        }
    }
    private func resetLabel(_ usage: AIUse) -> String {
        switch usage.id {
        case "default": "指定しない"
        case "edition", "selection": standard(usage)
        default: "デフォルト"
        }
    }
    private func rows(_ uses: [AIUse]) -> some View {
        ForEach(uses) { usage in
            Button { task = usage } label: {
                HStack(spacing: 10) {
                    Image(systemName: usage.icon).frame(width: 20).foregroundStyle(.secondary)
                    Text(usage.title).layoutPriority(1)
                    Spacer(minLength: 4)
                    VStack(alignment: .trailing, spacing: 3) {
                        if let p = snapshot.profile(usage.id) {
                            if !providers.contains(p.provider) {
                                Text("利用不可").foregroundStyle(.secondary)
                            } else if snapshot.assignments[usage.id] == nil {
                                Text("デフォルト").font(.caption).foregroundStyle(.secondary)
                                    .padding(.horizontal, 6).padding(.vertical, 3)
                                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 5))
                            } else {
                                Text(p.name)
                            }
                        } else {
                            let detail = standard(usage)
                            Text(detail.isEmpty ? "未設定" : detail).foregroundStyle(.secondary)
                        }
                    }.multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true)
                }.frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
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
        } else if !providers.isEmpty {
            Button("新しいプロファイル", systemImage: "plus") { draft = AIProfile(provider: "") }
        } else {
            Text("「AI の設定」で接続先を用意すると、プロファイルを作れます。")
        }
    }
    @ViewBuilder private func choices(_ usage: AIUse) -> some View {
        let selected = snapshot.profiles.first { $0.id == snapshot.assignments[usage.id] }
        Section {
            if usage.id == "default", let selected {
                Button("デフォルトを編集", systemImage: "pencil") { draft = selected }
            }
            Button { save(snapshot.assigned(usage.id, to: nil)) } label: {
                HStack { Text(resetLabel(usage)); Spacer(); if selected == nil { Image(systemName: "checkmark") } }
            }
            ForEach(snapshot.profiles.filter { $0.isDecision == (usage.id == "selection") && ($0.provider != "plamo" || translationTasks.contains(usage.id)) }) { p in
                Button { save(snapshot.assigned(usage.id, to: p.id)) } label: {
                    HStack { profileLabel(p); Spacer(); if selected?.id == p.id { Image(systemName: "checkmark") } }
                }.disabled(!providers.contains(p.provider))
            }
        } footer: {
            if usage.id == "selection" {
                Text(library.state.settings.enabled && (library.state.settings.later?.minimum ?? 0) > 0
                    ? "自動保存はオンです。" : "自動保存は停止中です。「自動保存と要約」と関心の学習を確認してください。")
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
        let settings = library.state.settings
        let translationOnly = (task.map { translationTasks.contains($0.id) } ?? true) &&
            !config.assignments.contains { $0.value == draft.id && !translationTasks.contains($0.key) }
        let providers = translationOnly ? settings.providers : settings.generalProviders
        let levels = draft.provider == "ollama-cloud" ? settings.reasoningLevels?[draft.model] ?? [] : []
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
                    if !providers.contains(draft.provider) {
                        Text(draft.provider.isEmpty ? "選択してください" : "利用不可").tag(draft.provider)
                    }
                    ForEach(providers, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                }.pickerStyle(.menu).onChange(of: draft.provider) { draft.model = "" }
                if providers.contains(draft.provider) {
                    ModelPicker(models: settings.models?[draft.provider] ?? [], model: $draft.model, allowCustom: draft.provider != "plamo")
                        .id(draft.provider)
                        .onChange(of: draft.model) { draft.reasoning = nil }
                    if let first = levels.first {
                        Picker("思考レベル", selection: Binding(
                            get: { draft.reasoning ?? first },
                            set: { draft.reasoning = $0 }
                        )) {
                            ForEach(levels, id: \.self) { Text(reasoningLabels[$0] ?? $0).tag($0) }
                        }.pickerStyle(.menu)
                    }
                } else {
                    Picker("モデル", selection: .constant("")) {
                        Text("選択してください").tag("")
                    }.pickerStyle(.menu).disabled(true)
                }
            }
        }
        if !uses.isEmpty { Text("変更先（\(uses.count) 用途）　" + uses.joined(separator: "、")) }
        Button(task == nil || !draft.id.isEmpty ? "保存" : "作成して選択") {
            var next = config
            var p = draft
            p.name = p.name.trimmed
            p.model = p.model.trimmed
            p.reasoning = levels.first.flatMap { draft.reasoning ?? $0 }
            if let index = next.profiles.firstIndex(where: { $0.id == p.id }) { next.profiles[index] = p }
            else { p.id = UUID().uuidString; next.profiles.append(p) }
            if let task { next.assignments[task.id] = p.id }
            save(next)
        }.disabled(!providers.contains(draft.provider) || draft.model.trimmed.isEmpty || draft.name.trimmed.isEmpty)
        if !draft.id.isEmpty && uses.isEmpty {
            DestructiveActionButton("プロファイルを削除") { deleting = true }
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

private struct LaterPreferences: View {
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State var options: LaterOptions

    var body: some View {
        Form {
            Section("あとで読む") {
                Picker("RSS の新着から自動で追加", selection: $options.minimum) {
                    Text("手動で追加する").tag(0)
                    Text("厳選する（80 点以上）").tag(80)
                    Text("幅広く拾う（55 点以上）").tag(55)
                }
                if let decision = library.state.settings.ai?.profile("selection") {
                    Text("記事の選別　\(decision.name)（Ollama Cloud）").font(.caption)
                    Text("自動保存が有効な間、見出し・抜粋・関心スコア・同じ話題の既読有無を送ります。").font(.caption)
                }
                Text("関心の学習が有効なとき、1 回の取得につき上位 3 件まで追加します。").font(.caption)
                Picker("要点・話題・質問例", selection: $options.provider) {
                    Text("作成しない").tag("")
                    if let p = library.state.settings.ai?.profile("laterSummary") {
                        let saved = options.provider
                        Text(p.name + " · " + library.providerLabel(p.provider)).tag(saved.isEmpty ? p.provider : saved)
                    } else {
                        ForEach(library.state.settings.generalProviders, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                    }
                }
                if options.provider.isEmpty {
                    Text("保存した記事を AI に送りません。").font(.caption)
                } else if library.isLocalMac && (library.state.settings.ai?.profile("laterSummary")?.provider ?? options.provider) == "ollama" {
                    Text("保存した記事の冒頭 8,000 文字までをこの Mac で処理します。").font(.caption)
                } else {
                    Text("有効にすると、今後手動・自動で保存した記事の冒頭最大 8,000 文字を選んだ接続先に送ります。利用料が発生する場合があります。").font(.caption)
                }
            }
            Section {
                AsyncButton("設定を保存", icon: "checkmark") {
                    try await library.settings(["later": options])
                    dismiss()
                }
            }
        }.navigationTitle("自動保存と要約")
    }
}

private struct RssPreferences: View {
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var options: RssOptions
    @State private var unread = false
    @State private var query = ""

    init(initial: RssOptions) {
        _options = State(initialValue: initial)
    }

    private struct Update: Encodable, Sendable {
        let rss: RssOptions
        let prepareUnread: Bool
    }

    private func selection(_ values: Binding<[String]>, _ value: String) -> Binding<Bool> {
        Binding(get: { values.wrappedValue.contains(value) }, set: { on in
            values.wrappedValue.removeAll { $0 == value }
            if on { values.wrappedValue.append(value) }
        })
    }

    var body: some View {
        let feeds = library.state.sources.filter {
            $0.single != true && !$0.blocked && $0.status != "停止" && !$0.url.contains("…")
        }.sorted { $0.title < $1.title }
        let folders = Set(feeds.flatMap(\.folderNames) + options.folders).sorted()
        let selected = Set(options.folders)
        let ids = Set(options.feeds)
        let count = feeds.filter { ids.contains($0.id) || !selected.isDisjoint(with: $0.folderNames) }.count
        let providers = library.state.settings.generalProviders
        let active = !options.provider.isEmpty
        Form {
            Section {
                let summary = library.state.settings.ai?.profile("rssSummary")
                let translation = library.state.settings.ai?.profile("rssTranslation")
                if let summary, translation != nil {
                    Toggle("自動生成", isOn: Binding(
                        get: { !options.provider.isEmpty },
                        set: { options.provider = $0 ? summary.provider : "" }
                    ))
                } else {
                    Picker(summary == nil && translation == nil ? "AI 接続先" : "デフォルトの AI 接続先", selection: $options.provider) {
                        Text("オフ").tag("")
                        ForEach(providers, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                    }
                }
                if let ai = library.state.settings.ai {
                    if let p = ai.profile("rssSummary") { Text("要約　\(p.name) · \(library.providerLabel(p.provider))") }
                    if let p = ai.profile("rssTranslation") { Text("翻訳　\(p.name) · \(library.providerLabel(p.provider))") }
                }
                if active { Toggle("今ある未読記事も対象にする", isOn: $unread) }
            } footer: {
                Text(providers.isEmpty ? "「AI の設定」で接続先を用意してください。" :
                    "あとで読むに追加しなくても、対象の新着記事の本文を選んだ AI に送り、日本語の要約と訳文を用意します。利用料が発生する場合があります。")
            }
            Section {
                AsyncButton("設定を保存", icon: "checkmark") {
                    try await library.settings(Update(rss: options, prepareUnread: active && unread))
                    dismiss()
                }.disabled(active && (count == 0 || !providers.contains(options.provider)))
            }
            if active {
                Section("対象の配信元　\(count) 件") {
                    if feeds.isEmpty { Text("購読と AI の送信許可を確認してください。") }
                    if feeds.count > 8 { TextField("配信元を検索", text: $query) }
                }
                if !folders.isEmpty {
                    Section("フォルダ") {
                        ForEach(folders.filter { query.isEmpty || $0.localizedCaseInsensitiveContains(query) }, id: \.self) { name in
                            Toggle(name, isOn: selection($options.folders, name))
                        }
                    }
                }
                Section("フィード") {
                    ForEach(feeds.filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }) { feed in
                        let inherited = !selected.isDisjoint(with: feed.folderNames)
                        let label = ([feed.title] + feed.folderNames).joined(separator: " · ")
                        Toggle(label, isOn: inherited ? .constant(true) : selection($options.feeds, feed.id))
                            .disabled(inherited)
                    }
                }
            }
        }.navigationTitle("要約と翻訳の自動生成")
    }
}

private struct ModelPicker: View {
    let models: [String]
    @Binding var model: String
    let allowCustom: Bool
    @State private var manual = false

    var body: some View {
        let custom = manual || (!model.isEmpty && !models.contains(model))
        if !models.isEmpty {
            Picker("モデル", selection: Binding(
                get: { custom ? "*" : model },
                set: { value in
                    manual = value == "*"
                    model = manual ? "" : value
                }
            )) {
                Text("選択してください").tag("")
                ForEach(models, id: \.self) { Text($0).tag($0) }
                if allowCustom { Text("その他（ID を入力）").tag("*") }
            }
        }
        if models.isEmpty || custom {
            TextField("モデル ID", text: $model)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
        }
    }
}

private struct VampSettingsView: View {
    @Environment(Library.self) private var library
    @State private var baseUrl = ""
    @State private var apiKey = ""
    @State private var busy = false
    @State private var error = ""
    @State private var confirmingDisconnect = false

    private var connected: Bool {
        !(library.state.settings.vampBaseUrl ?? "").isEmpty
    }
    private var models: Int {
        library.state.settings.models?["vamp"]?.count ?? 0
    }

    var body: some View {
        Form {
            Section {
                TextField("推論 URL", text: $baseUrl)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    #endif
                SecureField(connected ? "新しい API キー" : "API キー", text: $apiKey)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
            } header: {
                Text("接続先")
            } footer: {
                Text("公開 HTTPS の推論 URL を入力してください。API キーは Yomu ホストで暗号化して保存します。")
            }
            Section {
                if connected {
                    LabeledContent("接続済み") {
                        Text(library.state.settings.vampBaseUrl ?? "")
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    LabeledContent("モデル", value: "\(models) 件")
                    Text("プロファイルを作成するときに vamp のモデルを選べます。")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if !error.isEmpty {
                    Text(error).font(.caption).foregroundStyle(.red)
                }
                Button(connected ? "再設定" : "接続してモデルを取得") {
                    connect()
                }
                .disabled(busy || baseUrl.trimmingCharacters(in: .whitespaces).isEmpty || apiKey.isEmpty)
                if connected {
                    Button("接続を解除", role: .destructive) { confirmingDisconnect = true }
                        .disabled(busy)
                }
            }
        }
        .navigationTitle("vamp（推論サーバー）")
        .formStyle(.grouped)
        .onAppear {
            if baseUrl.isEmpty { baseUrl = library.state.settings.vampBaseUrl ?? "" }
        }
        .confirmationDialog("vamp の接続を解除しますか？", isPresented: $confirmingDisconnect) {
            Button("解除", role: .destructive) { disconnect() }
            Button("キャンセル", role: .cancel) {}
        } message: {
            Text("保存済みの API キーも削除されます。")
        }
    }

    private func connect() {
        let url = baseUrl.trimmingCharacters(in: .whitespaces)
        let key = apiKey
        apiKey = ""
        busy = true
        error = ""
        Task {
            defer { busy = false }
            do {
                try await library.vamp(VampRequest(baseUrl: url, apiKey: key))
                baseUrl = library.state.settings.vampBaseUrl ?? url
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func disconnect() {
        busy = true
        error = ""
        Task {
            defer { busy = false }
            do {
                try await library.vamp(VampRequest(disconnect: true))
                apiKey = ""
                baseUrl = ""
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
