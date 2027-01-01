import SwiftUI

struct ArticleView: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @ScaledMetric(relativeTo: .body) private var bodySize: CGFloat = ReaderType.reading
    var body: some View {
        VStack(spacing: 0) {
            if let article = reader.pinned, let current = reader.current {
                if current.revision != article.revision {
                    Button("記事が更新されました　最新版を開く") { reader.select(current, exact: true) }.padding(Space.sm)
                }
                ReaderText(article: article, current: current, bodySize: bodySize)
                    .task(id: library.syncError == nil && current.content == "partial") {
                        if current.revision == article.revision { await reader.expandExcerpt(current) }
                    }
                    .id("\(article.id):\(article.revision)")
                    .onChange(of: current.revision) {
                        if current.content == "full", article.content != "full" || current.episode?.starts != nil, article.revision + 1 == current.revision {
                            reader.select(current, exact:true)
                        }
                    }
                Divider()
                Actions(article: article, current: current)
            } else if reader.shelf == .podcasts {
                ContentUnavailableView("エピソードを選択", systemImage: "headphones")
            } else {
                ContentUnavailableView(
                    "記事を選択", systemImage: "text.alignleft", description: shortcuts ? Text("J / K で前後の記事に移動します。") : nil)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Ink.paper)
    }
}

private struct BriefView: View {
    @AppStorage("webSearch") private var webSearch = true
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @Environment(\.scenePhase) var phase
    let brief: ReadingBrief

    var body: some View {
        if brief.summary != nil {
            DisclosureGroup("要約") {
                VStack(alignment: .leading, spacing: Space.sm) {
                    Text(brief.summary ?? "").textSelection(.enabled)
                    Text((brief.topics ?? []).joined(separator: " ・ ")).foregroundStyle(Ink.dim).font(.caption)
                    ForEach(brief.questions ?? [], id: \.self) { question in
                        Button(question, systemImage: "arrow.up.circle") {
                            guard let article = reader.pinned, reader.sendingQuestion == nil else { return }
                            let scope = Discussion(title: article.title, ids: [article.id], revision: article.revision)
                            reader.thread = nil
                            reader.panel = .chat(scope)
                            reader.sendChat(question, in: scope, web: webSearch, fromDraft: false, ids: scope.ids)
                        }.disabled(reader.sendingQuestion != nil).accessibilityHint("AI に送信")
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        if brief.status == "failed" {
            Button("要約を再試行", systemImage: "arrow.clockwise") {
                reader.refreshArticle(.summary)
            }.disabled(reader.refreshingArticle)
        } else if brief.status != "ready" {
            Text(brief.summary == nil ? "要約を作成中" : "更新中").foregroundStyle(Ink.dim)
                .task(id: phase) {
                    while phase == .active && !Task.isCancelled {
                        do { try await Task.sleep(for: .seconds(4)) } catch { return }
                        if library.syncError != nil { return }
                        await library.sync()
                    }
                }
        }
    }
}

private struct PostQuote<Body: View>: View {
    let post: QuotedPost?
    @ViewBuilder var content: () -> Body

    var body: some View {
        if let post {
            VStack(alignment: .leading, spacing: Space.sm) {
                let header = HStack {
                    Text("引用元").foregroundStyle(.secondary)
                    Text(post.name).fontWeight(.semibold)
                    if !post.handle.isEmpty { Text("@" + post.handle).foregroundStyle(.secondary) }
                    Spacer(minLength: 0)
                    if post.url != nil { Image(systemName: "arrow.up.right") }
                }.font(.subheadline).frame(minHeight: 32).contentShape(Rectangle())
                if let url = post.url {
                    Link(destination: url) { header }.buttonStyle(.plain)
                } else { header }
                content()
            }
            .padding(Space.md)
            .background(Ink.ink.opacity(0.035), in: RoundedRectangle(cornerRadius: Radius.control))
            .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.ink.opacity(0.15)))
        } else { content() }
    }
}

private struct ArticleCode: View {
    let language: String
    let source: AttributedString
    let size: CGFloat
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.sm) {
                Image(systemName: "chevron.left.forwardslash.chevron.right").accessibilityHidden(true)
                Text(verbatim: language.isEmpty ? "コード" : language)
                    .font(.caption).textSelection(.disabled)
                Spacer(minLength: Space.xs)
                Button {
                    let text = String(source.characters)
                    #if os(macOS)
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                    #else
                    UIPasteboard.general.string = text
                    #endif
                    copied = true
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain)
                    .accessibilityLabel(copied ? "コピーしました" : "コードをコピー")
                    .help("コードをコピー")
                    .task(id: copied) {
                        guard copied else { return }
                        do { try await Task.sleep(for: .seconds(1.8)) } catch { return }
                        copied = false
                    }
            }.padding(.leading, Space.lg).padding(.trailing, Space.xs)
                .font(.body).foregroundStyle(Ink.dim)
            ScrollView(.horizontal) {
                Text(source).font(.system(size: size * 0.83, design: .monospaced))
                    .lineSpacing(size * 0.25).fixedSize().textSelection(.enabled)
                    .padding(.horizontal, Space.lg)
            }.padding(.bottom, Space.lg)
        }
        .background(Ink.list, in: .rect(cornerRadius: Radius.row))
        .overlay { RoundedRectangle(cornerRadius: Radius.row).strokeBorder(Ink.line).allowsHitTesting(false) }
        .clipShape(.rect(cornerRadius: Radius.row))
    }
}

private let headingLevels: [AccessibilityHeadingLevel] = [.h1, .h2, .h3, .h4, .h5, .h6]

private struct CueTime: View {
    let article: Article
    let audio: EpisodeAudio
    let start: Int
    let end: Int
    let play: () -> Void

    var body: some View {
        let active = audio.owns(article) && audio.second >= start && audio.second < end
        Button(timeLabel(start), systemImage: active ? "waveform" : "play.circle", action: play)
            .font(.callout.monospacedDigit())
            .foregroundStyle(active ? Ink.link : Ink.dim)
            .padding(.horizontal, Space.sm)
            .frame(minHeight: 44)
            .background(active ? Ink.focus : Color.clear, in: Capsule())
    }
}

// Observe the one-second clock here. Only a change of turn updates the reader.
private struct TranscriptClock: ViewModifier {
    let article: Article
    let audio: EpisodeAudio
    @Binding var cue: Int?

    func body(content: Content) -> some View {
        let current = audio.owns(article) ? article.episode?.cue(at: audio.second) : nil
        content.onChange(of: current, initial: true) { _, next in cue = next }
    }
}

private struct ReaderText: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    // ForEach also gives chapters, media and attachments integer IDs starting at zero.
    private struct ParagraphTarget: Hashable { let index: Int }
    @State private var position: ParagraphTarget?
    @State private var cue: Int?
    @State private var browsing = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var playing: Bool { article.episode != nil && audio.owns(article) && audio.active }
    private var following: Bool { playing && !browsing && cue != nil }
    private var audio: EpisodeAudio { library.audio }
    let article, current: Article
    let bodySize: CGFloat

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xl) {
                    if article.episode == nil { header }
                    if let episode = article.episode {
                        ListeningControls(article: article, current: current, episode: episode, audio: audio).id("episode-player")
                    }
                    if let video = article.video {
                        Text(video.starts.isEmpty ? "字幕がないため、動画の説明を表示しています" :
                                (video.automatic ? "書き起こし · 自動字幕" : "書き起こし · 公開字幕"))
                            .font(.callout).foregroundStyle(Ink.dim)
                    }
                    if current.revision == article.revision, let prepared = current.rss {
                        BriefView(brief: prepared)
                    } else if (current.saved && article.revision == current.revision) || current.reading?.revision == article.revision, let brief = current.reading?.brief {
                        BriefView(brief: brief)
                    }
                    let items = Dictionary(grouping: (article.inserts ?? []).enumerated(), by: { $0.element.before })
                    if article.episode == nil, let cover = article.image,
                        article.inserts?.contains(where: { $0.kind == "photo" }) != true {
                        ReaderPhoto(kind: "article", id: article.id, key: cover)
                    }
                    LazyVStack(alignment: .leading, spacing: bodySize * 1.1) {
                        ForEach(items[0] ?? [], id: \.offset) { index, item in
                            InlineMedia(article: article, index: index, item: item)
                        }
                        ForEach(Array(article.paragraphs.enumerated()), id: \.offset) { i, paragraph in
                            let language = article.codeBlocks?[String(i)]
                            let rank = article.headings?[String(i)].flatMap { (1...6).contains($0) ? $0 : nil }
                            PostQuote(post: article.quotedPost.flatMap { $0.paragraph == i ? $0 : nil }) {
                                Group {
                                    if let language {
                                        ArticleCode(language: language,
                                                    source: highlighted(paragraph, translated: false, highlights: current.highlights, revision: article.revision, index: i, syntax: article.syntax?[String(i)]),
                                                    size: bodySize)
                                            .contextMenu {
                                                Button(shortcuts ? "ハイライトを追加　H" : "ハイライトを追加") { reader.highlight(i) }
                                                Button("AIに質問") { reader.askHere(i) }
                                            }
                                    } else {
                                        VStack(alignment: .leading, spacing: Space.sm) {
                                            if let episode = article.episode, let starts = episode.starts, starts.indices.contains(i) {
                                                HStack(spacing: Space.md) {
                                                    CueTime(article: article, audio: audio, start: starts[i], end: starts.indices.contains(i + 1) ? starts[i + 1] : Int.max) {
                                                        browsing = false
                                                        audio.play(article, at: starts[i], in: library)
                                                    }
                                                    Button("ハイライト", systemImage: "highlighter") {
                                                        reader.highlight(i, seconds: starts[i])
                                                    }.labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44)
                                                }.buttonStyle(.borderless)
                                            }
                                            if let video = article.video, video.starts.indices.contains(i), let url = article.url.link {
                                                let seconds = video.starts[i]
                                                Link(destination: url.appending(queryItems: [URLQueryItem(name: "t", value: "\(seconds)s")])) {
                                                    Label(String(format: "%d:%02d", seconds / 60, seconds % 60), systemImage: "play.circle")
                                                        .font(.callout.monospacedDigit()).foregroundStyle(Ink.dim)
                                                }
                                            }
                                            let only = reader.translation.mode == "3" && reader.translation.lines[i] != nil
                                            SelectablePassage(reader.translation.original(paragraph, at: i), index: i,
                                                translated: only, secondary: false, size: bodySize, rank: rank,
                                                article: article, highlights: current.highlights, reader: reader, currentCue: cue == i)
                                            if let translated = reader.translation.secondLine(i) {
                                                SelectablePassage(translated, index: i, translated: true, secondary: true,
                                                    size: bodySize, rank: rank, article: article, highlights: current.highlights, reader: reader, currentCue: cue == i)
                                            }
                                        }
                                        .padding(.top, rank.map { $0 <= 2 ? bodySize : bodySize * 0.5 } ?? 0)
                                        .accessibilityHeading(rank.map { headingLevels[$0 - 1] } ?? .unspecified)
                                    }
                                }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .textSelection(.enabled)
                                    .background {
                                        if reader.selectedParagraph == i {
                                            RoundedRectangle(cornerRadius: Radius.control).fill(Ink.glow).padding(-5)
                                        }
                                    }
                                    .contentShape(Rectangle())
                                    .onTapGesture { reader.selectedParagraph = reader.selectedParagraph == i ? nil : i }
                                    .accessibilityAction(named: "この段落を選択") { reader.selectedParagraph = i }
                            }
                            .id(ParagraphTarget(index: i))
                            ForEach(items[i+1] ?? [], id: \.offset) { index, item in
                                InlineMedia(article: article, index: index, item: item)
                            }
                        }
                    }.scrollTargetLayout()
                    if current.revision == article.revision {
                        if current.content == "queued" || current.content == "fetching" {
                            Text("本文を取得中…").foregroundStyle(Ink.dim).task {
                                while !Task.isCancelled {
                                    do { try await Task.sleep(for: .seconds(2)) } catch { return }
                                    await library.sync()
                                }
                            }
                        } else if current.content == "excerpt" || (current.content == "partial" && current.episode == nil) {
                            Text("抜粋のみ").foregroundStyle(Ink.dim)
                        }
                    }
                    ForEach(Array((article.attachments ?? []).filter { $0 != article.episode?.audio }.enumerated()), id: \.offset) { i, attachment in
                        if let url = attachment.link { Link("添付ファイル \(i+1)　↗", destination: url) }
                    }
                    if reader.shelf == .saved && current.saved {
                        Button((reader.rows.count > 1 ? "読み終えて次へ" : "読み終える") + (shortcuts ? "　E" : "")) {
                            reader.finishLater()
                        }.buttonStyle(.borderedProminent)
                    }
                    OtherSources(article: article)
                }.padding(.horizontal, Space.xl).padding(.vertical, Space.xxl)
                    .frame(maxWidth: bodySize * 37 + 48, alignment: .leading).frame(maxWidth: .infinity)
            }
            .scrollPosition(id: $position, anchor: .top)
            .modifier(TranscriptClock(article: article, audio: audio, cue: $cue))
            .onScrollPhaseChange { _, phase in
                if phase == .interacting, article.episode?.starts != nil { browsing = true }
            }
            .onChange(of: following ? cue : nil) { old, next in
                guard let next, article.paragraphs.indices.contains(next) else { return }
                let nearby = old.map { abs(next - $0) == 1 } ?? false
                withAnimation(nearby && !reduceMotion ? .easeOut(duration: 0.26) : nil) {
                    proxy.scrollTo(ParagraphTarget(index: next), anchor: .top)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if playing, cue != nil {
                    Button(browsing ? "再生位置に戻る" : "プレーヤーへ",
                           systemImage: browsing ? "waveform" : "arrow.up") {
                        browsing.toggle()
                        if browsing { proxy.scrollTo("episode-player", anchor: .top) }
                    }
                    .buttonStyle(.borderless).frame(maxWidth: .infinity, minHeight: 44)
                    .background(.regularMaterial)
                }
            }
            .onChange(of: reader.selectedParagraph) { _, next in
                if let next { browsing = true; proxy.scrollTo(ParagraphTarget(index: next)) }
            }
            .onAppear {
                if reader.selectedParagraph != nil { browsing = true }
                if let target = reader.paragraph, article.paragraphs.indices.contains(target) {
                    proxy.scrollTo(ParagraphTarget(index: target), anchor: .top)
                }
            }
            .task(id: position) {
                guard let position = position?.index, !following, article.revision == current.revision else { return }
                reader.paragraph = position
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
                guard !following else { return }
                let next = ReadingPosition(revision: article.revision, paragraph: position, offset: 0)
                if next != current.position { library.update(current, "position", .position(next)) }
            }
        }
    }

    @ViewBuilder private var header: some View {
        HStack {
            SourceIcon(
                title: article.source, id: article.sourceId,
                url: library.state.sources.first { $0.id == article.sourceId }?.icon)
            Text(article.source).fontWeight(.medium)
            Text(article.date, format: .dateTime.month().day().hour().minute()).foregroundStyle(.secondary)
        }.font(.subheadline)
        if let author = article.author, !author.isEmpty {
            Text(author).font(.subheadline).foregroundStyle(.secondary)
        }
        Text(article.title).font(.system(size: bodySize * 1.65, weight: .bold)).lineSpacing(5).textSelection(.enabled)
        if !current.tags.isEmpty || current.level != "off" {
            HStack {
                if current.level != "off" {
                    Image(systemName: current.level == "star" ? "star.fill" : "highlighter").foregroundStyle(Ink.gold)
                }
                Text(current.tags.map { "#" + $0 }.joined(separator: "  ")).foregroundStyle(.secondary)
            }.font(.subheadline)
        }
    }
}

private struct Actions: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var editingNote = false
    @State private var note = ""
    @State private var evaluating = false
    let article, current: Article
    private var selected: Citation? {
        guard let i = reader.selectedParagraph else { return nil }
        return article.cite(i)
    }

    var body: some View {
        VStack(spacing: 0) {
            if let selected {
                HStack {
                    Label("段落 \(selected.paragraph + 1) を選択中", systemImage: "text.quote").font(.caption)
                    Spacer()
                    IconButton("選択を解除", "xmark") { reader.selectedParagraph = nil }
                }.padding(.horizontal)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) {
                    traversal
                    Spacer()
                    marks
                    Spacer()
                    tools
                }
                HStack(spacing: 0) {
                    traversal
                    Spacer()
                    compactMarks
                    Spacer()
                    tools
                }
                VStack {
                    HStack(spacing: 0) {
                        traversal
                        Spacer()
                        tools
                    }
                    HStack(spacing: 0) { marks }
                }
            }.padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
        }
    }

    @ViewBuilder private var traversal: some View {
        IconButton("前の記事", "chevron.up", key: "K") { reader.navigate(-1) }
        IconButton("次の記事", "chevron.down", key: "J") { reader.navigate(1) }
    }

    @ViewBuilder private var marks: some View {
        IconButton(current.read ? "未読に戻す" : "既読にする", current.read ? "checkmark.circle" : "circle", key: "M") {
            reader.perform("m")
        }
        compactMarks
    }

    @ViewBuilder private var compactMarks: some View {
        if let url = article.shareURL {
            ShareLink(item: url) {
                Image(systemName: "square.and.arrow.up")
                    .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("URL を共有").help("URL を共有")
        }
        IconButton(current.saved ? "保存を解除" : "あとで読む", current.saved ? "bookmark.fill" : "bookmark", key: "S") {
            reader.perform("s")
        }
        .foregroundStyle(current.saved ? Ink.link : .primary)
        IconButton("スター", current.level == "star" ? "star.fill" : "star", key: "F") { reader.perform("f") }
            .foregroundStyle(current.level == "star" ? Ink.gold : .primary)
        IconButton("スターと強調", "slider.horizontal.3", key: "R") { evaluating = true }
            .popover(isPresented: $evaluating) { Feedback(article: current).presentationDetents([.medium, .large]) }
    }

    @ViewBuilder private var tools: some View {
        IconButton("記事のメモ", "square.and.pencil", key: "B") { reader.panel = .memos }
        TranslationMenu()
        IconButton("AI に質問", "sparkles", key: "A") { reader.askHere() }
        if let url = article.url.link {
            Link(destination: url) {
                Image(systemName: "arrow.up.right.square")
                    .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("原文を開く").help("原文を開く")
        }
        Menu {
            Button(shortcuts ? "ハイライトを追加　H" : "ハイライトを追加", systemImage: "highlighter") { reader.highlight() }
            if library.state.sources.contains(where: { $0.id == current.sourceId && $0.single == true && !$0.blocked }) {
                Button(current.episode == nil ? "このサイトを購読" : "この番組を購読", systemImage: "dot.radiowaves.left.and.right") {
                    reader.panel = .subscribe(current.url, from: current)
                }
            }
            Button(current.read ? "未読に戻す" : "既読にする") { reader.perform("m") }
            if !current.saved {
                Button("メモを付けてあとで読む", systemImage: "square.and.pencil") {
                    note = ""
                    editingNote = true
                }
            }
            Button("タグを編集") { reader.panel = .tags(current) }
            if current.revision == article.revision {
                Section {
                    if article.episode == nil, article.url.link != nil {
                        Button("記事を再読み込み", systemImage: "arrow.clockwise") { reader.refreshArticle(.extract) }
                    }
                    let brief = current.rss ?? current.reading?.brief
                    Group {
                        Button(brief?.summary == nil ? "要約を作成" : "要約を再生成", systemImage: "doc.text") {
                            reader.refreshArticle(.summary)
                        }
                        if current.saved || current.rss?.translation != nil {
                            Button("要約と翻訳を再生成", systemImage: "sparkles") { reader.refreshArticle(.generate) }
                        }
                    }.disabled(article.paragraphs.isEmpty || ["queued", "running"].contains(brief?.status ?? ""))
                }.disabled(reader.refreshingArticle || current.content == "queued" || current.content == "fetching")
            }
            Button(current.muted ? "ミュートを解除" : "ミュート") { library.update(current, "muted", .flag(!current.muted)) }
            Button("この購読元の記事") { reader.filter(.source(current.sourceId)) }
        } label: {
            Image(systemName: "ellipsis.circle").frame(minWidth: minimumTarget, minHeight: minimumTarget)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("記事の操作")
        .sheet(isPresented: $editingNote) {
            VStack(alignment: .leading, spacing: Space.lg) {
                Text("保存メモ").font(.headline)
                TextField("どこで、何が気になった？", text: $note, axis: .vertical)
                    .lineLimit(3...6).textFieldStyle(.roundedBorder)
                HStack {
                    Text("\(note.utf16.count) / 1,000").font(.caption).foregroundStyle(Ink.dim)
                    Spacer()
                    Button("キャンセル") { editingNote = false }
                    Button("保存") {
                        var edits: [Change] = []
                        if !current.saved {
                            edits.append(Change(target: current.id, field: "saved", value: .flag(true), base: current.version))
                        }
                        edits.append(Change(target: current.id, field: "memo", value: .memo(Memo(text: note.trimmed, kind: .saved)), base: current.version))
                        library.enqueue(edits)
                        editingNote = false
                    }.disabled(note.trimmed.isEmpty || note.utf16.count > 1000).buttonStyle(.borderedProminent)
                }
            }.padding().frame(minWidth: 280).presentationDetents([.medium, .large])
        }
    }
}

struct Feedback: View {
    @Environment(Library.self) var library
    @Environment(\.dismiss) var dismiss
    let article: Article
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.lg) {
                Text("スターと強調").font(.headline)
                Text("\(article.score) 点　\(article.reason)").foregroundStyle(.secondary)
                HStack {
                    change("読みたい", "feedback", "more")
                    change("今は違う", "feedback", "less")
                }.buttonStyle(.bordered)
                change("評価を取り消す", "feedback", "clear")
                Divider()
                change("スター", "manual", "star")
                change("強調", "manual", "highlight")
                change("スターと強調を外す", "manual", "off")
                change("自動に戻す", "manual", "inherit")
            }.padding(Space.xl).frame(maxWidth: .infinity, alignment: .leading)
        }.frame(idealWidth: 310, idealHeight: 360).scrollBounceBehavior(.basedOnSize)
    }

    private func change(_ caption: String, _ field: String, _ value: String) -> some View {
        Button {
            library.update(article, field, .text(value))
            dismiss()
        } label: {
            HStack {
                Text(caption)
                if field == "manual" && value == article.manual { Image(systemName: "checkmark") }
            }.frame(minHeight: minimumTarget)
        }
    }
}

private struct OtherSources: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let article: Article

    var body: some View {
        if let story = article.storyId {
            let hidden = Set(library.state.sources.filter { $0.muted || $0.status == "停止" }.map(\.id))
            let peers = library.state.articles.filter {
                $0.storyId == story && $0.sourceId != article.sourceId && !$0.muted && !hidden.contains($0.sourceId)
            }.sorted { $0.published > $1.published }.prefix(5)
            if !peers.isEmpty {
                Divider()
                Text("ほかの配信元から").font(.subheadline).foregroundStyle(.secondary)
                ForEach(peers) { peer in
                    Button("\(peer.source) ・ \(peer.title)") { reader.select(peer) }
                }
            }
        }
    }
}

func highlighted(_ text: String, translated: Bool, highlights: [Highlight]?, revision: Int,
                 index: Int, syntax: [[Int]]? = nil) -> AttributedString {
    var body = AttributedString(text)
    if let syntax {
        let count = text.utf16.count
        for span in syntax where span.count == 3 {
            let start = span[0], end = span[1], tone = span[2]
            guard start >= 0, end > start, end <= count, Ink.syntax.indices.contains(tone),
                  let range = Range(NSRange(location: start, length: end - start), in: text),
                  let lower = AttributedString.Index(range.lowerBound, within: body),
                  let upper = AttributedString.Index(range.upperBound, within: body) else { continue }
            body[lower..<upper].foregroundColor = Ink.syntax[tone]
        }
    }
    guard let highlights else { return body }
    for h in highlights where h.revision == revision && h.paragraph == index {
        if let range = h.range(in: text, translated: translated),
           let a = AttributedString.Index(range.lowerBound, within: body),
           let b = AttributedString.Index(range.upperBound, within: body) {
            body[a..<b].backgroundColor = Color.yellow.opacity(0.35)
        }
    }
    return body
}

extension Article {
    var shareURL: URL? {
        guard let link = (url.isEmpty ? episode?.audio : url)?.link,
            let parts = URLComponents(url: link, resolvingAgainstBaseURL: false),
            !url.isEmpty || parts.query == nil
        else { return nil }
        let secret = "token|password|signature|secret|^key$|^auth|^x-amz-"
        if parts.queryItems?.contains(where: { $0.name.range(of: secret, options: [.regularExpression, .caseInsensitive]) != nil }) == true {
            return nil
        }
        return link
    }
}
