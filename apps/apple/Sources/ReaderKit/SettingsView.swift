import CoreImage.CIFilterBuiltins
import SwiftUI

private struct SettingsDelta: Encodable {
    var days: Int?
    var enabled: Bool?
    var times: [String]?
    var weekdays: [Int]?
    var zone: String?
    var email: Route?
    var webhook: Route?

    init(_ initial: Preferences, _ next: Preferences) {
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
            Section {
                NavigationLink("AI の設定") { AISettingsView() }
            }
            DisclosureGroup("関心の学習") {
                Toggle("自動でスター・強調を付ける", isOn: $settings.enabled)
                Picker("評価の半減期", selection: $settings.days) {
                    ForEach([7, 21, 60], id: \.self) { Text("\($0) 日").tag($0) }
                }
                Button("予測を隠して評価") { reader.panel = .assessment }.buttonStyle(.bordered)
                DestructiveActionButton("関心履歴を削除") { clearing = true }
            }
            DisclosureGroup("定時便と外部配信") {
                TextField("時刻（07:30, 12:15）", text: $times).autocorrectionDisabled()
                TextField("タイムゾーン", text: $settings.zone).autocorrectionDisabled()
                DaysPicker(weekdays: $settings.weekdays)
                Text("時刻や曜日を空にすると定時便を休止します。").font(.caption).foregroundStyle(.secondary)
                if !library.isLocalMac {
                    route("メール", binding: $settings.email)
                    route("Webhook", binding: $settings.webhook)
                }
                Text("有効にすると、サーバーに登録された本人宛ての送信先に配信されます。").font(.caption).foregroundStyle(.secondary)
                NavigationLink("定時便を追加・管理") { SeriesView() }
                NavigationLink("配信履歴") { DeliveryList() }
                NavigationLink("専用 RSS") { FeedSettings() }
            }
            Section {
                AsyncButton("設定を保存", icon: "checkmark") {
                    settings.times = try parseTimes(times, zone: settings.zone)
                    settings.zone = settings.zone.trimmed
                    try await library.settings(SettingsDelta(initial, settings))
                    reader.panel = nil
                }
                .buttonStyle(.borderedProminent)
            }
            DisclosureGroup("端末とデータの管理") {
                destinationButton("端末とサインアウト") { reader.panel = .devices }
                destinationButton("購読元の管理・OPML") { reader.panel = .sources }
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

    private func destinationButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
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

struct DestructiveActionButton: View {
    let title: String
    let action: () -> Void

    init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    var body: some View {
        Button(role: .destructive, action: action) {
            Text(title)
        }
        .buttonStyle(.bordered)
        .tint(.red)
        .accessibilityLabel(title)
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
    @State private var deadline = Date.distantPast
    @State private var copied = false
    @State private var devices: [Device] = []
    @State private var revoke: Device?
    @State private var signOut = false
    var body: some View {
        Form {
            Section("新しい端末を追加") {
                VStack(spacing: Space.md) {
                    if code.isEmpty {
                        Text("自分のスマートフォンやブラウザーで同じライブラリを開けます。コードは5分間、1回だけ使えます。")
                            .foregroundStyle(.secondary)
                        issue.buttonStyle(.borderedProminent).controlSize(.large)
                    } else {
                        ticket
                        issue.buttonStyle(.bordered)
                        Text("再発行すると、前のコードは使えなくなります。").font(.footnote).foregroundStyle(.secondary)
                    }
                }.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, Space.sm)
            }
            Section("登録済みの端末") {
                ForEach(devices) { device in
                    HStack {
                        Text(device.name)
                        Spacer()
                        if device.id == library.session?.deviceId {
                            Text("この端末").foregroundStyle(.secondary)
                        } else {
                            DestructiveActionButton("失効") { revoke = device }
                        }
                    }
                }
            }
            DestructiveActionButton("この端末からサインアウト") { signOut = true }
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
    private var issue: some View {
        AsyncButton(code.isEmpty ? "ワンタイムコードを発行" : "再発行",
                    icon: code.isEmpty ? "qrcode" : "arrow.clockwise") {
            struct Pairing: Decodable { let code: String }
            let until = Date.now.addingTimeInterval(300)
            let value: Pairing = try await library.api.post("code", Empty())
            copied = false
            deadline = until
            code = value.code
        }
    }

    private var ticket: some View {
        let image = qr
        return TimelineView(.periodic(from: .now, by: 1)) { context in
            let seconds = Int(ceil(deadline.timeIntervalSince(context.date)))
            if seconds <= 0 {
                Text("有効期限が切れました。もう一度発行してください。")
            } else {
                VStack(spacing: Space.md) {
                    Text("新しい端末で QR コードを読み取るか、下の16文字を入力してください。")
                        .foregroundStyle(.secondary)
                    if let image {
                        Image(decorative: image, scale: 1).resizable().interpolation(.none).scaledToFit()
                            .frame(width: 164, height: 164).padding().background(.white, in: RoundedRectangle(cornerRadius: 10))
                            .privacySensitive()
                    }
                    Text(PairingCode.grouped(code)).font(.title3.monospaced().weight(.semibold))
                        .lineLimit(1).minimumScaleFactor(0.7).textSelection(.enabled).privacySensitive()
                    Text(String(format: "残り %d:%02d · 1回のみ有効", seconds / 60, seconds % 60))
                        .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                    Button(copied ? "コピーしました" : "コードをコピー", systemImage: copied ? "checkmark" : "doc.on.doc") {
                        #if os(macOS)
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(code, forType: .string)
                        #else
                            UIPasteboard.general.setItems([["public.utf8-plain-text": code]],
                                options: [.localOnly: true, .expirationDate: deadline])
                        #endif
                        copied = true
                    }.buttonStyle(.borderedProminent).controlSize(.large)
                }
            }
        }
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
