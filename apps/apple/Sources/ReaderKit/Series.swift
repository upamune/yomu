import SwiftUI

func parseTime(_ text: String, zone: String) throws -> [String] {
    let value = text.trimmed
    guard TimeZone(identifier: zone.trimmed) != nil else {
        throw Problem("タイムゾーンは Asia/Tokyo などを指定してください。")
    }
    guard !value.isEmpty else { return [] }
    guard value.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil else {
        throw Problem("時刻は HH:mm 形式で 1 つ指定してください。")
    }
    return [value]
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
