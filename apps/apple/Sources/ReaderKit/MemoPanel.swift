import SwiftUI

private enum MemoEntry: Identifiable {
    case memo(Memo)
    case highlight(Highlight)

    var id: String {
        switch self {
        case .memo(let m): "m:" + m.id
        case .highlight(let h): "h:" + h.id
        }
    }
    var createdAt: Int64 {
        switch self {
        case .memo(let m): m.createdAt
        case .highlight(let h): h.createdAt ?? 0
        }
    }
    var label: String {
        switch self {
        case .memo(let m): m.kind == .saved ? "保存時" : m.kind == .ai ? "AI" : "メモ"
        case .highlight: "ハイライト"
        }
    }
}

struct MemoPanel: View {
    @Environment(Reader.self) private var reader
    @Environment(Library.self) private var library
    let article: Article
    @State private var filter = 0
    @State private var query = ""
    @State private var editing: Memo?
    @State private var removal: MemoEntry?

    private var entries: [MemoEntry] {
        var result: [MemoEntry] = []
        if filter != 2 {
            for m in article.memos ?? [] where query.isEmpty || m.text.localizedCaseInsensitiveContains(query) {
                result.append(.memo(m))
            }
        }
        if filter != 1 {
            for h in article.highlights ?? [] where query.isEmpty || (h.quote + " " + h.note).localizedCaseInsensitiveContains(query) {
                result.append(.highlight(h))
            }
        }
        return result.sorted { $0.createdAt > $1.createdAt }
    }

    var body: some View {
        let draft = Binding(get: { reader.memoDrafts[article.id] ?? "" }, set: { reader.memoDrafts[article.id] = $0 })
        let rows = entries
        VStack(spacing: Space.md) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Space.lg) {
                    ForEach(Array(["すべて", "メモ", "ハイライト"].enumerated()), id: \.offset) { i, title in
                        Button { filter = i } label: {
                            Text(title).font(.subheadline.weight(.medium))
                                .foregroundStyle(filter == i ? Ink.ink : Ink.ink.opacity(0.65))
                                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                .overlay(alignment: .bottom) {
                                    if filter == i { Rectangle().fill(Ink.link).frame(height: 2) }
                                }
                        }.buttonStyle(.plain).accessibilityAddTraits(filter == i ? .isSelected : [])
                    }
                }.padding(.horizontal)
            }.fixedSize(horizontal: false, vertical: true)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.md) {
                        if rows.isEmpty {
                            Text(query.isEmpty ? (filter == 2 ? "ハイライトはありません" : "この記事にメモを残せます") : "一致するメモはありません").foregroundStyle(.secondary)
                        }
                        ForEach(rows) { entry in
                            row(entry)
                            Divider()
                        }
                    }.padding(.horizontal)
                }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .onChange(of: rows.first?.id) { _, id in
                    if let id { proxy.scrollTo(id, anchor: .top) }
                }
            }
            VStack(spacing: Space.sm) {
                TextField("この記事にメモ…", text: draft, axis: .vertical)
                    .textFieldStyle(.plain).lineLimit(2...5)
                HStack {
                    Button("引用を追加", systemImage: "highlighter") { reader.highlight() }
                        .buttonStyle(.plain).foregroundStyle(.secondary).disabled(article.paragraphs.isEmpty)
                    Spacer()
                    if draft.wrappedValue.utf16.count > 4000 { Text("4,000文字まで").font(.caption) }
                    Button("追加") {
                        library.update(article, "memo", .memo(Memo(text: draft.wrappedValue.trimmed)))
                        draft.wrappedValue = ""
                        if filter == 2 { filter = 0 }
                        query = ""
                    }.buttonStyle(.borderedProminent)
                        .disabled(draft.wrappedValue.trimmed.isEmpty || draft.wrappedValue.utf16.count > 4000)
                }
            }.padding(Space.md).overlay(RoundedRectangle(cornerRadius: 14).stroke(.quaternary)).padding([.horizontal,.bottom])
        }
        .searchable(text: $query, prompt: "メモや引用を検索")
        .toolbar {
            Button("AI に質問", systemImage: "sparkles") { reader.askHere() }
        }
        .sheet(item: $editing) { memo in
            EditMemo(value: memo) { updated in
                library.update(article, "memo", .memo(updated))
            }
        }
        .confirmationDialog("削除しますか？", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }), presenting: removal) { entry in
            Button("削除", role: .destructive) {
                switch entry {
                case .memo(let memo): library.update(article, "memo", .text(memo.id))
                case .highlight(let h): library.update(article, "annotation", .text(h.id))
                }
            }
        }
    }

    @ViewBuilder private func row(_ entry: MemoEntry) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack {
                Text(entry.label)
                if entry.createdAt > 0 {
                    Text(Date(timeIntervalSince1970: Double(entry.createdAt) / 1000).formatted(date: .numeric, time: .shortened))
                }
                Spacer()
                Menu {
                    Button("編集") {
                        switch entry {
                        case .memo(let memo): editing = memo
                        case .highlight(let h): reader.panel = .annotation(article, h)
                        }
                    }
                    Button("削除", role: .destructive) { removal = entry }
                } label: { Image(systemName: "ellipsis").frame(width: 32, height: 32) }
                .menuStyle(.borderlessButton).accessibilityLabel("メモの操作")
            }.font(.caption).foregroundStyle(.secondary)
            switch entry {
            case .memo(let memo): Text(memo.text).textSelection(.enabled)
            case .highlight(let h):
                Button {
                    Task { await reader.open(article.id, revision: h.revision, at: h.paragraph, mark: h) }
                } label: {
                    Text(h.quote).multilineTextAlignment(.leading).padding(Space.sm)
                        .frame(maxWidth: .infinity, alignment: .leading).background(Ink.gold.opacity(0.12))
                }.buttonStyle(.plain)
                if !h.note.isEmpty { Text(h.note).textSelection(.enabled) }
            }
        }
    }
}

private struct EditMemo: View {
    @Environment(\.dismiss) private var dismiss
    @State var value: Memo
    let save: (Memo) -> Void
    var body: some View {
        VStack {
            TextField("メモを編集", text: $value.text, axis: .vertical).lineLimit(3...8).textFieldStyle(.roundedBorder)
            HStack {
                Button("キャンセル") { dismiss() }
                Button("保存") {
                    value.text = value.text.trimmed
                    save(value)
                    dismiss()
                }.buttonStyle(.borderedProminent).disabled(value.text.trimmed.isEmpty || value.text.utf16.count > 4000)
            }
        }.padding().frame(minWidth: 280).presentationDetents([.medium,.large])
    }
}
