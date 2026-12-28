import CoreImage.CIFilterBuiltins
import SwiftUI

private struct SettingsDelta: Encodable {
    var later: LaterOptions?
    var days: Int?
    var enabled: Bool?
    var times: [String]?
    var weekdays: [Int]?
    var zone: String?
    var email: Route?
    var webhook: Route?

    init(_ initial: Preferences, _ next: Preferences) {
        if initial.later != next.later { later = next.later }
        if initial.days != next.days { days = next.days }
        if initial.enabled != next.enabled { enabled = next.enabled }
        if initial.times != next.times { times = next.times }
        if initial.weekdays != next.weekdays { weekdays = next.weekdays }
        if initial.zone != next.zone { zone = next.zone }
        if initial.email != next.email { email = next.email }
        if initial.webhook != next.webhook { webhook = next.webhook }
    }
}

struct SettingsView: View {
    @Environment(Library.self) var library
    @Environment(Reader.self) var reader
    @State private var settings: Preferences
    @State private var times: String
    @State private var clearing = false
    private let initial: Preferences

    init(initial: Preferences) {
        self.initial = initial
        _settings = State(initialValue: initial)
        _times = State(initialValue: initial.times.joined(separator: ", "))
    }

    var body: some View {
        Form {
            Section("AI プロバイダー") {
                NavigationLink("AI の設定") { AISettingsView() }
                if library.state.settings.providers.isEmpty {
                    Text("接続先がありません。サーバーで AI の接続先を有効にしてから同期してください。")
                } else {
                    Picker("この端末で使う AI", selection: Binding(
                        get: { library.preferredProvider },
                        set: { provider in
                            library.chooseProvider(provider)
                            reader.translation = ReadingText()
                            if reader.thread == nil { reader.provider = provider }
                        }
                    )) {
                        if library.preferredProvider.isEmpty { Text("選んでください").tag("") }
                        ForEach(library.state.settings.providers, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                    }
                    Text("「AI の設定」で標準にした質問・翻訳・Wiki に、この端末で使う接続先です。").font(.caption)
                }
            }
            Section {
                NavigationLink("RSS の要約と翻訳") {
                    RssPreferences(initial: library.state.settings.rss ?? RssOptions())
                }
            }
            Section("あとで読む") {
                Picker("RSS の新着から自動で追加", selection: Binding(
                    get: { settings.later?.minimum ?? 0 },
                    set: { value in
                        var options = settings.later ?? LaterOptions()
                        options.minimum = value
                        settings.later = options
                    }
                )) {
                    Text("手動で追加する").tag(0)
                    Text("厳選する（80 点以上）").tag(80)
                    Text("幅広く拾う（55 点以上）").tag(55)
                }
                if let decision = library.state.settings.ai?.profile("selection") {
                    Text("記事の選別　\(decision.name)（Ollama Cloud）").font(.caption)
                    Text("自動保存が有効な間、見出し・抜粋・関心スコア・同じ話題の既読有無を送ります。").font(.caption)
                }
                Text("関心の学習が有効なとき、1 回の取得につき上位 3 件まで追加します。").font(.caption)
                Picker("要点・話題・質問例", selection: Binding(
                    get: { settings.later?.provider ?? "" },
                    set: { value in
                        var options = settings.later ?? LaterOptions()
                        options.provider = value
                        settings.later = options
                    }
                )) {
                    Text("作成しない").tag("")
                    if let p = library.state.settings.ai?.profile("laterSummary") {
                        let saved = settings.later?.provider ?? ""
                        Text(p.name + " · " + library.providerLabel(p.provider)).tag(saved.isEmpty ? p.provider : saved)
                    } else {
                        ForEach(settings.providers, id: \.self) { Text(library.providerLabel($0)).tag($0) }
                    }
                }
                if settings.later?.provider.isEmpty ?? true {
                    Text("保存した記事を AI に送りません。").font(.caption)
                } else if library.isLocalMac && (library.state.settings.ai?.profile("laterSummary")?.provider ?? settings.later?.provider) == "ollama" {
                    Text("保存した記事の冒頭 8,000 文字までをこの Mac で処理します。").font(.caption)
                } else {
                    Text("有効にすると、今後手動・自動で保存した記事の冒頭最大 8,000 文字を選んだ接続先に送ります。利用料が発生する場合があります。").font(.caption)
                }
            }
            Section("関心") {
                Toggle("自動でスター・強調を付ける", isOn: $settings.enabled)
                Picker("評価の半減期", selection: $settings.days) {
                    ForEach([7, 21, 60], id: \.self) { Text("\($0) 日").tag($0) }
                }
                Button("予測を隠して評価") { reader.panel = .assessment }
                Button("関心履歴を削除", role: .destructive) { clearing = true }
            }
            Section("定時便") {
                TextField("時刻（07:30, 12:15）", text: $times).autocorrectionDisabled()
                TextField("タイムゾーン", text: $settings.zone).autocorrectionDisabled()
                DaysPicker(weekdays: $settings.weekdays)
                Text("時刻や曜日を空にすると定時便を休止します。").font(.caption).foregroundStyle(.secondary)
            }
            if !library.isLocalMac {
                route("メール", binding: $settings.email)
                route("Webhook", binding: $settings.webhook)
            }
            Section {
                AsyncButton("設定を保存", icon: "checkmark") {
                    settings.times = try parseTimes(times, zone: settings.zone)
                    settings.zone = settings.zone.trimmed
                    try await library.settings(SettingsDelta(initial, settings))
                    reader.panel = nil
                }
            } footer: {
                Text("有効にすると、サーバーに登録された本人宛ての送信先に配信されます。")
            }
            Section {
                NavigationLink("定時便を追加・管理") { SeriesView() }
                NavigationLink("配信履歴") { DeliveryList() }
                NavigationLink("専用 RSS") { FeedSettings() }
                Button("端末とサインアウト") { reader.panel = .devices }
                Button("購読元の管理・OPML") { reader.panel = .sources }
            }
        }.confirmationDialog("関心履歴を削除しますか？", isPresented: $clearing) {
            Button("削除", role: .destructive) {
                Task {
                    do { try await library.send("history/clear", Empty()) } catch {
                        library.notice = error.localizedDescription
                    }
                }
            }
        }
    }

    private func route(_ title: String, binding: Binding<Route>) -> some View {
        Section(title) {
            Toggle("配信する", isOn: binding.enabled)
            Picker("タイミング", selection: binding.mode) {
                Text("新着ごと").tag("instant")
                Text("定時便").tag("edition")
            }
            Picker("記事", selection: binding.filter) {
                Text("すべて").tag("all")
                Text("スターと強調").tag("picks")
                Text("スターのみ").tag("stars")
            }
        }
    }
}

private struct FeedSettings: View {
    @Environment(Library.self) var library
    @State private var query = ""
    @State private var issues = false
    @State private var url = ""

    var body: some View {
        Form {
            Toggle("定時便を一号ずつ配信", isOn: $issues)
            if !issues {
                Picker("保存検索", selection: $query) {
                    Text("すべて").tag("")
                    ForEach(library.state.settings.searches, id: \.self) { Text($0).tag($0) }
                }
            }
            AsyncButton("この端末の専用 URL を発行") {
                struct Request: Encodable {
                    let query: String
                    let issues: Bool
                }
                struct Link: Decodable { let path: String }
                let link: Link = try await library.api.post(
                    "rss", Request(query: issues ? "" : query, issues: issues))
                guard let origin = library.session?.origin,
                    let issued = URL(string: link.path, relativeTo: origin), issued.host == origin.host
                else { throw Problem("URL を発行できません。") }
                url = issued.absoluteString
            }
            if !url.isEmpty {
                Section("この URL を他の人に共有しないでください") { Text(url).textSelection(.enabled).privacySensitive() }
            }
        }.navigationTitle("専用 RSS")
    }
}

private struct DeliveryList: View {
    @Environment(Library.self) var library
    @State private var retry: Delivery?
    let labels = ["queued": "送信待ち", "sending": "送信中", "accepted": "受理済み", "held": "保留", "failed": "失敗"]
    var body: some View {
        List(library.state.deliveries) { event in
            VStack(alignment: .leading, spacing: Space.tight) {
                Text(event.title).fontWeight(.medium)
                Text(
                    "\(event.channel)　\(labels[event.status] ?? event.status)　\(Date(timeIntervalSince1970:Double(event.at)/1000).formatted())"
                )
                .font(.caption).foregroundStyle(.secondary)
                if ["held", "failed"].contains(event.status) { Button("再送…") { retry = event } }
            }
        }.overlay {
            if library.state.deliveries.isEmpty { ContentUnavailableView("配信履歴はありません", systemImage: "tray") }
        }
        .navigationTitle("配信履歴")
        .confirmationDialog(
            "すでに届いている可能性があります。再送しますか？", isPresented: Binding(get: { retry != nil }, set: { if !$0 { retry = nil } }),
            presenting: retry
        ) { item in
            Button("再送する") {
                Task {
                    do { try await library.send("retry", ["id": item.id]) } catch {
                        library.notice = error.localizedDescription
                    }
                }
            }
        }
    }
}

struct DeviceList: View {
    @Environment(Library.self) var library
    @State private var code = ""
    @State private var devices: [Device] = []
    @State private var revoke: Device?
    @State private var signOut = false
    var body: some View {
        Form {
            Section("登録済みの端末") {
                ForEach(devices) { device in
                    HStack {
                        Text(device.name)
                        Spacer()
                        if device.id == library.session?.deviceId {
                            Text("この端末").foregroundStyle(.secondary)
                        } else {
                            Button("失効", role: .destructive) { revoke = device }
                        }
                    }
                }
            }
            Section("端末を追加") {
                AsyncButton("使い切りコードを発行") {
                    struct Pairing: Decodable { let code: String }
                    let value: Pairing = try await library.api.post("code", Empty())
                    code = value.code
                }
                if !code.isEmpty {
                    Text(code).font(.body.monospaced()).textSelection(.enabled).privacySensitive()
                    if let image = qr {
                        Image(decorative: image, scale: 1).resizable().interpolation(.none).scaledToFit().frame(
                            width: 170, height: 170
                        )
                        .padding().background(.white).privacySensitive()
                    }
                }
            }
            Button("この端末からサインアウト", role: .destructive) { signOut = true }
        }
        .task {
            do { try await reload() } catch { library.notice = error.localizedDescription }
        }
        .confirmationDialog(
            "この端末のキャッシュと未送信の変更（\(library.pending.count) 件）を消去します。", isPresented: $signOut, titleVisibility: .visible
        ) {
            Button("サインアウト", role: .destructive) { Task { await library.signOut() } }
        }
        .confirmationDialog(
            "この端末の認証を失効しますか？", isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } }),
            presenting: revoke
        ) { target in
            Button("「\(target.name)」を失効", role: .destructive) {
                Task {
                    do {
                        try await library.send("revoke", ["id": target.id])
                        try await reload()
                    } catch { library.notice = error.localizedDescription }
                }
            }
        }
    }
    private func reload() async throws {
        struct Result: Decodable { let devices: [Device] }
        let result: Result = try await library.api.get("devices")
        devices = result.devices
    }
    private var qr: CGImage? {
        let generator = CIFilter.qrCodeGenerator()
        generator.message = Data(code.utf8)
        guard let output = generator.outputImage else { return nil }
        return CIContext().createCGImage(output, from: output.extent)
    }
}

struct Assessment: View {
    struct Sample: Decodable { let id, title, source: String }
    struct Week: Decodable {
        let week: String
        let count: Int
        let precision, miss, lift: Double
    }
    struct Metrics: Decodable { let weeks: [Week] }
    @Environment(Library.self) var library
    @State private var sample: Sample?
    @State private var weeks: [Week] = []
    @State private var rating = false

    var body: some View {
        Form {
            Section("予測を見ずに評価") {
                if let sample {
                    Text(sample.source).foregroundStyle(.secondary)
                    Text(sample.title).font(.headline)
                    rate(sample, true)
                    rate(sample, false)
                } else {
                    AsyncButton("記事を無作為に選ぶ") { sample = try await library.api.get("sample") }
                }
            }
            ForEach(weeks, id: \.week) { week in
                Section("\(week.week)　\(week.count) 件") {
                    LabeledContent("スターの的中率", value: week.precision.formatted(.percent.precision(.fractionLength(1))))
                    LabeledContent("見逃し率", value: week.miss.formatted(.percent.precision(.fractionLength(1))))
                    LabeledContent("新着順との差", value: week.lift.formatted(.percent.precision(.fractionLength(1))))
                }
            }
        }.task { do { try await metrics() } catch { library.notice = error.localizedDescription } }
    }

    private func metrics() async throws {
        let metrics: Metrics = try await library.api.get("metrics")
        weeks = metrics.weeks
    }
    private func rate(_ item: Sample, _ wanted: Bool) -> some View {
        AsyncButton(wanted ? "読みたい" : "今は違う") {
            struct Response: Encodable {
                let id: String
                let wanted: Bool
            }
            rating = true
            defer { rating = false }
            try await library.send("rate", Response(id: item.id, wanted: wanted))
            sample = nil
            try await metrics()
        }.disabled(rating)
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
        let providers = library.state.settings.providers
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
                    Picker(summary == nil && translation == nil ? "AI 接続先" : "標準の AI 接続先", selection: $options.provider) {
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
                Text(providers.isEmpty ? "サーバーで AI の接続先を有効にしてください。" :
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
        }.navigationTitle("RSS の要約と翻訳")
    }
}
