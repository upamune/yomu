import SwiftUI

struct Sidebar: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.tight) {
                YomuBrand()
                Spacer()
                IconButton("設定と配信", "gearshape") { reader.panel = .preferences }
            }.padding(.leading, Space.lg).padding(.trailing, Space.sm).frame(minHeight: 67)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xs) {
                    #if os(macOS)
                        menuRow("コマンド", icon: "command", target: .palette, key: "⌘ K")
                    #endif
                    menuRow("今日", icon: "sun.horizon", target: .briefing)
                    ForEach([Shelf.all, .unread, .saved, .podcasts, .archive, .picks, .stars, .muted], id: \.self) { item in
                        itemRow(item)
                    }
                    if library.state.articles.contains(where: { $0.duplicateOf != nil }) { itemRow(.duplicates) }
                    menuRow("ハイライト", icon: "highlighter", target: .notes, key: "N")
                    menuRow("AI アシスタント", icon: "sparkles", target: .chat(Discussion(title: "AI アシスタント", agent: true)))
                    menuRow("ライブラリに質問", icon: "text.bubble", target: .research, key: "Q")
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
                    ForEach(library.state.sources.filter { $0.single != true }) { source in itemRow(.source(source.id), source: source) }
                }.padding(.horizontal, Space.md).padding(.bottom, Space.lg)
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
                #if os(iOS)
                    if shortcuts { IconButton("コマンド", "command", key: "⌘ K") { reader.panel = .palette } }
                #endif
                if shortcuts { IconButton("ショートカット", "keyboard", key: "?") { reader.panel = .keys } }
            }.padding(Space.sm)
        }.background(Ink.rail)
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(.caption.weight(.semibold)).foregroundStyle(Ink.dim).padding(.leading, Space.md).padding(
            .top, 14
        ).padding(.bottom, Space.xs)
    }

    private func itemRow(_ shelf: Shelf, source: Source? = nil) -> some View {
        let selected = shelf == reader.shelf
        return Button {
            reader.filter(shelf)
        } label: {
            row(
                source?.title ?? shelf.label, icon: shelf.icon, source: source, selected: selected,
                key: ReaderCommand.jumps.first(where: { $0.shelf == shelf })?.id
            )
            .fontWeight(selected ? .semibold : .regular)
            .background(selected ? Ink.focus : .clear, in: .rect(cornerRadius: Radius.control))
        }.buttonStyle(.plain)
    }

    private func menuRow(_ title: String, icon: String, target: Panel, key: String? = nil) -> some View {
        Button {
            reader.panel = target
        } label: {
            row(title, icon: icon, key: key)
        }.buttonStyle(.plain)
    }

    private func row(_ title: String, icon: String, source: Source? = nil, selected: Bool = false, key: String? = nil)
        -> some View
    {
        HStack(spacing: Space.md) {
            if let source {
                SourceIcon(title: source.title, id: source.id, url: source.icon)
            } else {
                Image(systemName: icon).foregroundStyle(selected ? Ink.link : Ink.dim).frame(width: 20)
            }
            Text(title).foregroundStyle(selected ? Ink.link : Ink.ink).lineLimit(1)
            Spacer(minLength: 0)
            if shortcuts, let key { Text(key).font(.caption.monospaced()).foregroundStyle(Ink.dim) }
            if source?.muted == true { Image(systemName: "speaker.slash").accessibilityLabel("ミュート中") }
        }.padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: minimumTarget, alignment: .leading)
            .contentShape(Rectangle()).help(title)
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
        }.frame(width: 19, height: 19).clipShape(.rect(cornerRadius: Radius.small)).accessibilityHidden(true)
    }
}

struct Headlines: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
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
                HStack(spacing: Space.micro) {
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
                }.padding(.horizontal, Space.md).padding(.bottom, Space.sm)
            }
            if let problem = library.syncError {
                Button {
                    Task { await library.sync() }
                } label: {
                    Label("同期を再試行・未送信 \(library.pending.count)", systemImage: "icloud.slash")
                }.buttonStyle(.plain).foregroundStyle(Ink.danger).help(problem).padding(Space.sm)
            }
            if !library.conflicts.isEmpty {
                Button("同期の競合を確認（\(library.conflicts.count)）") { reader.panel = .conflicts }.padding(Space.sm)
            }
            if rows.isEmpty {
                emptyShelf.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollViewReader { proxy in
                    List(rows) { article in
                        ArticleRow(article: article, icon: sources[article.sourceId]?.icon)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 0, leading: Space.md, bottom: 1, trailing: Space.md))
                            .listRowSeparator(.hidden)
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                    .contentMargins(.bottom, Space.lg, for: .scrollContent)
                    .scrollPosition(id: $reader.firstRow, anchor: .top)
                    .onChange(of: reader.pinned?.id) { _, id in if let id { proxy.scrollTo(id) } }
                    .refreshable { await library.sync() }
                }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Ink.list)
            .onChange(of: reader.shelf == .unread ? rows.filter { !$0.read }.map(\.id) : [], initial: true) { _, _ in
                guard reader.shelf == .unread else { return }
                reader.retainUnread(rows)
            }
            .onChange(of: reader.searchFocused, initial: true) { _, value in searching = value }
            .onChange(of: searching) { _, value in reader.searchFocused = value }
            .confirmationDialog(
                "\(markAll.count) 件を既読にしますか？",
                isPresented: Binding(get: { !markAll.isEmpty }, set: { if !$0 { markAll = [] } })
            ) {
                Button("既読にする") { library.enqueue(markAll) }
            }
    }

    @ViewBuilder private var emptyShelf: some View {
        if reader.shelf == .podcasts {
            ContentUnavailableView {
                Label(reader.search.trimmed.isEmpty ? "エピソードはまだありません" : "該当するエピソードはありません", systemImage: "headphones")
            } actions: {
                if reader.search.trimmed.isEmpty {
                    Button("番組を探す") { reader.panel = .subscribe("") }.buttonStyle(.borderedProminent)
                } else {
                    Button("検索をクリア") { reader.filter(.podcasts) }
                        .buttonStyle(.bordered)
                }
            }
        } else if library.state.sources.isEmpty && library.state.articles.isEmpty && !reader.isSearching {
            ContentUnavailableView {
                Label("最初の記事を追加", systemImage: "bookmark")
            } description: {
                Text("記事の URL で「あとで読む」に保存できます。\nサイトの URL を入れると、購読できる RSS を探します。")
            } actions: {
                VStack(spacing: Space.lg) {
                    Button { reader.perform("l") } label: {
                        HStack(spacing: Space.md) {
                            Text("URL を追加")
                            if shortcuts { Text("L").font(.caption.monospaced()).opacity(0.85) }
                        }
                    }.buttonStyle(.borderedProminent).controlSize(.large)
                    Button("購読を移行する（OPML）") { reader.panel = .sources }
                        .buttonStyle(.bordered)
                }
            }
        } else if reader.shelf == .saved && !reader.isSearching {
            ContentUnavailableView {
                Label("あとで読む記事はありません", systemImage: "bookmark")
            } description: {
                Text("記事のしおりをタップするか、URL を直接追加できます。")
            } actions: {
                Button(shortcuts ? "URL を追加　L" : "URL を追加") { reader.perform("l") }.buttonStyle(.borderedProminent)
            }
        } else {
            ContentUnavailableView {
                Label("記事がありません", systemImage: "tray")
            } description: {
                Text("条件に一致する記事がありません。")
            } actions: {
                Button("すべての記事") { reader.filter(.all) }
            }
        }
    }

    private func header(_ rows: [Article]) -> some View {
        HStack(spacing: 0) {
            if sidebarButton { IconButton("ライブラリ", "sidebar.left") { reader.panel = .sidebar } }
            Text(reader.title).font(.title3.bold()).lineLimit(1).padding(.leading, Space.tight).help(reader.title)
            Text(reader.shelf == .unread ? rows.filter { !$0.read }.count : rows.count, format: .number).font(.subheadline.monospacedDigit()).foregroundStyle(Ink.dim)
                .padding(.leading, Space.sm)
            Spacer(minLength: 0)
            if reader.shelf == .saved {
                IconButton("URL を追加", "link.badge.plus", key: "L") { reader.perform("l") }
            }
            IconButton("検索", "magnifyingglass", key: "/") { reader.perform("/") }
            Menu {
                Button("URL をあとで読む", systemImage: "bookmark") { reader.perform("l") }
                Button("購読を追加", systemImage: "plus") { reader.panel = .subscribe("") }
                Button("購読元の管理", systemImage: "slider.horizontal.3") { reader.panel = .sources }
                Button("同期", systemImage: "arrow.clockwise") { Task { await library.sync() } }
                Button("表示中の記事を既読にする", systemImage: "checkmark.circle") {
                    reader.retainUnread(rows)
                    markAll = rows.filter { !$0.read }.map {
                        Change(target: $0.id, field: "read", value: .flag(true), base: $0.version)
                    }
                }.disabled(!rows.contains { !$0.read })
                Divider()
                Button("表示中の記事に質問（最大 50 件）", systemImage: "sparkles") {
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
        }.padding(.horizontal, Space.md).frame(minHeight: 66)
    }
}

private struct ArticleMeta: View {
    let article: Article
    let icon: String?
    let comparing: Bool

    var body: some View {
        HStack(spacing: Space.tight) {
            SourceIcon(
                title: article.source, id: article.sourceId,
                url: icon)
            Text(article.source).lineLimit(1)
            if article.saved, let score = article.reading?.score { Text("\(score)点").foregroundStyle(Ink.link).lineLimit(1) }
            if comparing { Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint) }
            if article.saved {
                Image(systemName: "bookmark.fill").foregroundStyle(Ink.link).accessibilityLabel("保存済み")
            }
            if article.level != "off" {
                Image(systemName: article.level == "star" ? "star.fill" : "highlighter").foregroundStyle(Ink.gold)
                    .accessibilityLabel(article.level == "star" ? "スター" : "強調")
            }
            Spacer(minLength: 1)
            if !article.read { Circle().fill(Ink.link).frame(width: 6, height: 6).accessibilityLabel("未読") }
            Text(article.date, format: .relative(presentation: .numeric, unitsStyle: .abbreviated)).lineLimit(
                1
            ).fixedSize()
        }.font(.caption).foregroundStyle(Ink.dim)
    }
}

struct ArticleRow: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @Environment(\.openWindow) var openWindow
    let article: Article
    let icon: String?
    private func episodeStatus(_ episode: Episode) -> String {
        if let second = article.played, second > 0 { return timeLabel(second) + " から再開" }
        return episode.duration.map(timeLabel) ?? "ポッドキャスト"
    }
    private var toggleRead: some View {
        Button(article.read ? "未読に戻す" : "既読にする", systemImage: article.read ? "circle" : "checkmark.circle") {
            library.update(article, "read", .flag(!article.read))
        }
    }

    private var toggleSaved: some View {
        Button(article.saved ? "保存を解除" : "あとで読む", systemImage: article.saved ? "bookmark.slash" : "bookmark") {
            library.update(article, "saved", .flag(!article.saved))
        }
    }

    var body: some View {
        let selected = reader.pinned?.id == article.id
        let comparing = reader.comparison.contains(article.id)
        Button {
            reader.select(article)
        } label: {
            VStack(alignment: .leading, spacing: Space.sm) {
                ArticleMeta(article: article, icon: icon, comparing: comparing)
                HStack(alignment: .top, spacing: Space.md) {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text(article.title).font(.body.weight(article.read ? .medium : .bold))
                            .lineLimit(2, reservesSpace: true)
                        Group {
                            if let episode = article.episode {
                                Label(episodeStatus(episode), systemImage: "headphones")
                            } else {
                                Text(article.memos?.first.map { "メモ · " + $0.text } ?? article.excerpt ?? "")
                            }
                        }.font(.subheadline).foregroundStyle(Ink.dim).lineLimit(1, reservesSpace: true)
                    }.lineSpacing(3).frame(maxWidth: .infinity, alignment: .leading)
                    Media("article", id: article.id, key: article.image, maximum: 160) { image in
                        if let image {
                            image.resizable().scaledToFill().frame(width: 68, height: 68).clipShape(
                                .rect(cornerRadius: Radius.control))
                        }
                    }.accessibilityHidden(true)
                }.frame(minHeight: 68, alignment: .top)
            }.multilineTextAlignment(.leading).padding(Space.lg)
                .background(selected ? Ink.paper : .clear, in: .rect(cornerRadius: Radius.row))
                .overlay(alignment: .bottom) { if !selected { Divider().padding(.horizontal, Space.lg) } }
                .contentShape(Rectangle())
        }.buttonStyle(.plain).help(article.title).accessibilityIdentifier("headline." + article.id)
            .swipeActions(edge: .leading) { toggleRead.tint(Ink.dim) }
            .swipeActions(edge: .trailing) { toggleSaved.tint(Ink.link) }
            .contextMenu {
                toggleRead
                toggleSaved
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
