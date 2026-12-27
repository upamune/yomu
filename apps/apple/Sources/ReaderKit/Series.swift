import SwiftUI

struct SeriesView: View {
    struct Schedule: Codable, Identifiable {
        var id: String?
        var title = ""
        var kind = "new"
        var folder: String?
        var query = ""
        var times = ["09:00"]
        var weekdays = [0]
        var zone = "Asia/Tokyo"
    }
    struct Series: Decodable { let series: [Schedule] }
    @Environment(Library.self) var library
    @State private var rows: [Schedule] = []
    @State private var draft = Schedule()
    @State private var times = "09:00"
    @State private var removing: Schedule?

    var body: some View {
        Form {
            if !rows.isEmpty {
                Section("追加した定時便") {
                    ForEach(rows) { item in
                        VStack(alignment: .leading, spacing: Space.tight) {
                            Text(item.title).font(.headline)
                            let days = item.weekdays.filter { (0...6).contains($0) }.map {
                                ["日", "月", "火", "水", "木", "金", "土"][$0]
                            }.joined()
                            Text([days, item.zone, item.times.joined(separator: "、")].joined(separator: "　"))
                                .foregroundStyle(.secondary)
                            Text(
                                [item.kind == "new" ? "新着" : "保存済み", item.folder ?? "", item.query].filter {
                                    !$0.isEmpty
                                }.joined(separator: "・"))
                            Button("配信を停止…", role: .destructive) { removing = item }
                        }
                    }
                }
            }
            Section("定時便を追加") {
                TextField("便の名前", text: $draft.title)
                Picker("対象", selection: $draft.kind) {
                    Text("新着").tag("new")
                    Text("あとで読むに追加").tag("saved")
                }
                Picker("フォルダ", selection: $draft.folder) {
                    Text("すべて").tag(nil as String?)
                    ForEach(Set(library.state.sources.flatMap(\.folderNames)).subtracting([""]).sorted(), id: \.self) {
                        Text($0).tag(Optional($0))
                    }
                }
                Picker("保存検索", selection: $draft.query) {
                    Text("絞り込まない").tag("")
                    ForEach(library.state.settings.searches, id: \.self) { Text($0).tag($0) }
                }
                TextField("時刻（07:30, 12:15）", text: $times)
                TextField("タイムゾーン", text: $draft.zone)
                DaysPicker(weekdays: $draft.weekdays)
                AsyncButton("定時便を追加", icon: "calendar.badge.plus") {
                    draft.times = try parseTimes(times, zone: draft.zone)
                    guard !draft.times.isEmpty else { throw Problem("時刻を指定してください。") }
                    try await library.send("series", draft)
                    draft = Schedule()
                    times = "09:00"
                    try await refresh()
                }.disabled(draft.title.trimmed.isEmpty || draft.weekdays.isEmpty)
            }
        }.navigationTitle("定時便の追加")
            .task { do { try await refresh() } catch { library.notice = error.localizedDescription } }
            .confirmationDialog(
                "定時便を削除しますか？", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                presenting: removing
            ) { target in
                Button("「\(target.title)」を削除", role: .destructive) {
                    guard let id = target.id else { return }
                    Task {
                        do {
                            try await library.send("series/remove", ["id": id])
                            try await refresh()
                        } catch { library.notice = error.localizedDescription }
                    }
                }
            }
    }
    private func refresh() async throws {
        let result: Series = try await library.api.get("series")
        rows = result.series
    }
}

func parseTimes(_ text: String, zone: String) throws -> [String] {
    let entries = text.split { ",、， ".contains($0) }.map { String($0) }
    guard entries.count <= 48,
        entries.allSatisfy({ $0.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil }),
        TimeZone(identifier: zone.trimmed) != nil
    else {
        throw Problem("時刻は HH:mm 形式で、タイムゾーンは Asia/Tokyo などを指定してください。")
    }
    return Array(Set(entries)).sorted()
}

struct DaysPicker: View {
    @Binding var weekdays: [Int]
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 42))]) {
            ForEach(Array(["日", "月", "火", "水", "木", "金", "土"].enumerated()), id: \.offset) { index, day in
                let on = weekdays.contains(index)
                Button {
                    if on {
                        weekdays.removeAll { $0 == index }
                    } else {
                        weekdays.append(index)
                        weekdays.sort()
                    }
                } label: {
                    Text(day).frame(minWidth: 40, minHeight: minimumTarget)
                        .foregroundStyle(on ? Ink.onLink : .primary)
                        .background(
                            on ? Ink.link : Color.secondary.opacity(0.1), in: .rect(cornerRadius: Radius.row))
                }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}
