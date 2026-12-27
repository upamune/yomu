import SwiftUI

struct Sidebar: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 5) {
                YomuMark().frame(width: 25, height: 25)
                Text("yomu").font(.system(size: 26, weight: .bold)).tracking(-1.5)
                Spacer()
                IconButton("設定と配信", "gearshape") { reader.panel = .preferences }
            }.padding(.leading, 18).padding(.trailing, 8).frame(minHeight: 67)
            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach([Shelf.all, .unread, .saved, .picks, .stars, .muted], id: \.self) { item in
                        itemRow(item)
                    }
                    menuRow("定時便", icon: "newspaper", target: .issue)
                    menuRow("Wiki", icon: "book.closed", target: .wiki)
                    menuRow("変更案（\(library.state.proposals.count)）", icon: "text.badge.checkmark", target: .proposals)
                    if !library.state.messages.isEmpty {
                        menuRow(
                            "会話履歴", icon: "bubble.left.and.bubble.right", target: .chat(Discussion(title: "会話履歴")))
                    }
                    if !library.conflicts.isEmpty {
                        menuRow(
                            "競合（\(library.conflicts.count)）", icon: "arrow.triangle.2.circlepath", target: .conflicts)
                    }
                    if !library.state.settings.searches.isEmpty {
                        heading("保存検索")
                        ForEach(library.state.settings.searches, id: \.self) { name in
                            Button {
                                reader.filter(.all, query: name)
                            } label: {
                                row(name, icon: "magnifyingglass")
                            }.buttonStyle(.plain)
                        }
                    }
                    let folders = Set(library.state.sources.flatMap(\.folderNames)).subtracting([""])
                    if !folders.isEmpty {
                        heading("フォルダ")
                        ForEach(folders.sorted(), id: \.self) { name in itemRow(.folder(name)) }
                    }
                    let tags = Set(library.state.articles.flatMap(\.tags))
                    if !tags.isEmpty {
                        heading("タグ")
                        ForEach(tags.sorted(), id: \.self) { name in itemRow(.tag(name)) }
                    }
                    HStack {
                        heading("購読")
                        Spacer()
                        IconButton("購読元の管理", "slider.horizontal.3") { reader.panel = .sources }
                        IconButton("購読を追加", "plus") { reader.panel = .subscribe("") }
                    }
                    ForEach(library.state.sources) { source in itemRow(.source(source.id), source: source) }
                    if library.state.sources.isEmpty {
                        Button("URL から購読を追加") { reader.panel = .subscribe("") }.padding(8)
                    }
                }.padding(.horizontal, 10).padding(.bottom, 16)
            }
            Divider()
            HStack {
                IconButton("同期", "arrow.triangle.2.circlepath") { Task { await library.sync() } }
                if library.syncing {
                    ProgressView().controlSize(.small)
                } else if !library.pending.isEmpty {
                    Text("未送信 \(library.pending.count)").font(.caption.monospacedDigit())
                }
                Spacer()
                IconButton("端末の管理", "desktopcomputer") { reader.panel = .devices }
                IconButton("ショートカット", "keyboard") { reader.panel = .keys }
            }.padding(8)
        }.background(scheme == .dark ? Color(white: 0.105) : Color(white: 0.93))
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.leading, 10).padding(
            .top, 14
        ).padding(.bottom, 4)
    }

    private func itemRow(_ shelf: Shelf, source: Source? = nil) -> some View {
        let selected = shelf == reader.shelf
        return Button {
            reader.filter(shelf)
        } label: {
            row(source?.title ?? shelf.label, icon: shelf.icon, source: source)
                .fontWeight(selected ? .semibold : .regular)
                .background(selected ? Color.paper(scheme) : .clear, in: .rect(cornerRadius: 8))
        }.buttonStyle(.plain)
    }

    private func menuRow(_ title: String, icon: String, target: Panel) -> some View {
        Button {
            reader.panel = target
        } label: {
            row(title, icon: icon)
        }.buttonStyle(.plain)
    }

    private func row(_ title: String, icon: String, source: Source? = nil) -> some View {
        HStack(spacing: 10) {
            if let source {
                SourceIcon(title: source.title, id: source.id, url: source.icon)
            } else {
                Image(systemName: icon).foregroundStyle(.secondary).frame(width: 20)
            }
            Text(title).lineLimit(1)
            Spacer(minLength: 0)
            if source?.muted == true { Image(systemName: "speaker.slash").accessibilityLabel("ミュート中") }
        }.padding(.horizontal, 10).frame(maxWidth: .infinity, minHeight: minimumTarget, alignment: .leading)
            .contentShape(Rectangle()).help(title)
    }
}

var minimumTarget: CGFloat {
    #if os(iOS)
        44
    #else
        34
    #endif
}

extension Color {
    static func paper(_ scheme: ColorScheme) -> Color { scheme == .dark ? Color(white: 0.163) : .white }
}

struct IconButton: View {
    let label: String
    let icon: String
    let action: () -> Void
    init(_ label: String, _ icon: String, action: @escaping () -> Void) {
        self.label = label
        self.icon = icon
        self.action = action
    }
    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.body.weight(.medium))
                .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
        }.buttonStyle(.plain).help(label).accessibilityLabel(label)
    }
}

struct SourceIcon: View {
    let title: String
    let id: String
    let url: String?
    var body: some View {
        Media("source", id: id, key: url, maximum: 64) { image in
            if let image {
                image.resizable().scaledToFill()
            } else {
                ZStack {
                    Color(
                        hue: Double(title.utf8.reduce(0) { ($0 + Int($1)) % 360 }) / 360, saturation: 0.56,
                        brightness: 0.68)
                    Text(title.isEmpty ? "•" : String(title.prefix(1))).font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                }
            }
        }.frame(width: 19, height: 19).clipShape(.rect(cornerRadius: 5)).accessibilityHidden(true)
    }
}

struct Headlines: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @Environment(\.colorScheme) private var scheme
    @FocusState private var searching: Bool
    @State private var markAll: [Change] = []
    let sidebarButton: Bool

    var body: some View {
        @Bindable var reader = reader
        let rows = reader.rows
        let sources = Dictionary(library.state.sources.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        VStack(spacing: 0) {
            header(rows)
            if reader.isSearching {
                HStack(spacing: 2) {
                    TextField("見出し・本文・タグを検索", text: $reader.search).focused($searching)
                        .textFieldStyle(.roundedBorder).onSubmit { searching = false }
                    let saved = library.state.settings.searches.contains(reader.search.trimmed)
                    IconButton(saved ? "保存検索を解除" : "検索を保存", saved ? "bookmark.fill" : "bookmark") {
                        let name = reader.search.trimmed
                        var names = library.state.settings.searches.filter { $0 != name }
                        if !saved { names.append(name) }
                        Task {
                            do { try await library.settings(["searches": names]) } catch {
                                library.notice = error.localizedDescription
                            }
                        }
                    }.disabled(reader.search.trimmed.isEmpty)
                    IconButton("検索を閉じる", "xmark") {
                        reader.search = ""
                        reader.isSearching = false
                    }
                }.padding(.horizontal, 12).padding(.bottom, 8)
            }
            if let problem = library.syncError {
                Button {
                    Task { await library.sync() }
                } label: {
                    Label("同期を再試行・未送信 \(library.pending.count)", systemImage: "icloud.slash")
                }.buttonStyle(.plain).foregroundStyle(.orange).help(problem).padding(8)
            }
            if !library.conflicts.isEmpty {
                Button("同期の競合を確認（\(library.conflicts.count)）") { reader.panel = .conflicts }.padding(8)
            }
            if rows.isEmpty {
                ContentUnavailableView {
                    Label("記事がありません", systemImage: "tray")
                } description: {
                    Text(library.state.sources.isEmpty ? "購読したサイトの新着がここに届きます。" : "条件に一致する記事がありません。")
                } actions: {
                    if library.state.sources.isEmpty {
                        Button("購読を追加") { reader.panel = .subscribe("") }
                            .buttonStyle(.borderedProminent)
                    } else {
                        Button("すべての記事") { reader.filter(.all) }
                    }
                }
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 1) {
                            ForEach(rows) { article in
                                ArticleRow(article: article, icon: sources[article.sourceId]?.icon)
                            }
                        }.scrollTargetLayout().padding(.horizontal, 10).padding(.bottom, 14)
                    }
                    .scrollPosition(id: $reader.firstRow, anchor: .top)
                    .onChange(of: reader.pinned?.id) { _, id in if let id { proxy.scrollTo(id) } }
                    .refreshable { await library.sync() }
                }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(scheme == .dark ? Color(white: 0.127) : Color(white: 0.955))
            .onChange(of: reader.searchFocused, initial: true) { _, value in searching = value }
            .onChange(of: searching) { _, value in reader.searchFocused = value }
            .confirmationDialog(
                "\(markAll.count) 件を既読にしますか？",
                isPresented: Binding(get: { !markAll.isEmpty }, set: { if !$0 { markAll = [] } })
            ) {
                Button("既読にする") { library.enqueue(markAll) }
            }
    }

    private func header(_ rows: [Article]) -> some View {
        HStack(spacing: 0) {
            if sidebarButton { IconButton("ライブラリ", "sidebar.left") { reader.panel = .sidebar } }
            Text(reader.title).font(.title3.bold()).lineLimit(1).padding(.leading, 6).help(reader.title)
            Text(rows.count, format: .number).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                .padding(.leading, 7)
            Spacer(minLength: 0)
            IconButton("検索", "magnifyingglass") { reader.perform("/") }
            Menu {
                Button("購読を追加", systemImage: "plus") { reader.panel = .subscribe("") }
                Button("購読元の管理", systemImage: "slider.horizontal.3") { reader.panel = .sources }
                Button("同期", systemImage: "arrow.clockwise") { Task { await library.sync() } }
                Button("表示中の記事を既読にする", systemImage: "checkmark.circle") {
                    markAll = rows.filter { !$0.read }.map {
                        Change(target: $0.id, field: "read", value: .flag(true), base: $0.version)
                    }
                }.disabled(!rows.contains { !$0.read })
                Divider()
                Button("表示中の記事に質問（最大 50 件）", systemImage: "bubble.left") {
                    reader.panel = .chat(Discussion(title: reader.title, ids: rows.prefix(50).map(\.id)))
                }.disabled(rows.isEmpty)
                if !reader.comparison.isEmpty {
                    Button("選んだ \(reader.comparison.count) 件を比較") {
                        reader.panel = .chat(Discussion(title: "選択した記事", ids: Array(reader.comparison)))
                    }
                    Button("比較対象を解除") { reader.comparison.removeAll() }
                }
            } label: {
                Image(systemName: "ellipsis.circle").frame(minWidth: minimumTarget, minHeight: minimumTarget)
            }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("記事の操作")
        }.padding(.horizontal, 10).frame(minHeight: 66)
    }
}

struct ArticleRow: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @Environment(\.colorScheme) var scheme
    @Environment(\.openWindow) var openWindow
    let article: Article
    let icon: String?
    var body: some View {
        let selected = reader.pinned?.id == article.id
        let comparing = reader.comparison.contains(article.id)
        Button {
            reader.select(article)
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    SourceIcon(
                        title: article.source, id: article.sourceId,
                        url: icon)
                    Text(article.source).lineLimit(1)
                    if comparing { Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint) }
                    if article.saved { Image(systemName: "bookmark.fill").accessibilityLabel("保存済み") }
                    if article.level != "off" {
                        Image(systemName: article.level == "star" ? "star.fill" : "highlighter").foregroundStyle(
                            .orange
                        )
                        .accessibilityLabel(article.level == "star" ? "スター" : "強調")
                    }
                    Spacer(minLength: 1)
                    if !article.read { Circle().fill(.blue).frame(width: 6, height: 6).accessibilityLabel("未読") }
                    Text(article.date, format: .relative(presentation: .numeric, unitsStyle: .abbreviated)).lineLimit(
                        1
                    ).fixedSize()
                }.font(.caption).foregroundStyle(.secondary)
                HStack(alignment: .top, spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(article.title).font(.body.weight(article.read ? .medium : .bold)).lineLimit(3)
                        if let intro = article.paragraphs.first {
                            Text(intro).font(.subheadline).lineLimit(2).foregroundStyle(.secondary)
                        }
                    }.lineSpacing(3).frame(maxWidth: .infinity, alignment: .leading)
                    Media("article", id: article.id, key: article.image, maximum: 160) { image in
                        if let image {
                            image.resizable().scaledToFill().frame(width: 68, height: 68).clipShape(
                                .rect(cornerRadius: 8))
                        }
                    }.accessibilityHidden(true)
                }
            }.multilineTextAlignment(.leading).padding(14)
                .background(selected ? Color.paper(scheme) : .clear, in: .rect(cornerRadius: 12))
                .overlay(alignment: .bottom) { if !selected { Divider().padding(.horizontal, 14) } }
                .contentShape(Rectangle())
        }.buttonStyle(.plain).help(article.title).accessibilityIdentifier("headline." + article.id)
            .contextMenu {
                Button(article.read ? "未読に戻す" : "既読にする") { library.update(article, "read", .flag(!article.read)) }
                Button(article.saved ? "保存を解除" : "あとで読む") { library.update(article, "saved", .flag(!article.saved)) }
                Button(comparing ? "比較対象を解除" : "比較対象に追加") {
                    if comparing {
                        reader.comparison.remove(article.id)
                    } else {
                        reader.comparison.insert(article.id)
                    }
                }.disabled(!comparing && reader.comparison.count >= 50)
                #if os(macOS)
                    Button("別のウインドウで開く") { openWindow(value: article.id) }
                #endif
            }
    }
}
