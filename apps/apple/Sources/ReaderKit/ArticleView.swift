import AVFoundation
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
                    .id("\(article.id):\(article.revision)")
                    .onChange(of: current.revision) {
                        if current.content == "full", article.content != "full" || current.episode?.starts != nil, article.revision + 1 == current.revision {
                            reader.select(current, exact:true)
                        }
                    }
                Divider()
                Actions(article: article, current: current)
            } else {
                ContentUnavailableView(
                    "記事を選択", systemImage: "text.alignleft", description: shortcuts ? Text("J / K で前後の記事に移動します。") : nil)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Ink.paper)
    }
}

private struct BriefView: View {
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
                        Button(question) {
                            if reader.question.trimmed.isEmpty { reader.question = question }
                            if let article = reader.pinned {
                                reader.thread = nil
                                reader.panel = .chat(Discussion(title: article.title, ids: [article.id], revision: article.revision))
                            }
                        }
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

private struct ReaderText: View {
    @Environment(\.showsShortcuts) private var shortcuts
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var position: Int?
    @State private var audio = EpisodeAudio()
    let article, current: Article
    let bodySize: CGFloat

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Space.xl) {
                    header
                    if let note = current.saveNote {
                        Label(note, systemImage: "square.and.pencil").font(.callout).foregroundStyle(Ink.dim).textSelection(.enabled)
                    }
                    if let episode = article.episode {
                        ListeningControls(article: article, current: current, episode: episode, audio: audio)
                    }
                    if let video = article.video {
                        Text(video.starts.isEmpty ? "字幕がないため、動画の説明を表示しています" :
                                (video.automatic ? "書き起こし · 自動字幕" : "書き起こし · 公開字幕"))
                            .font(.callout).foregroundStyle(Ink.dim)
                    }
                    if current.content == "excerpt" && article.revision == current.revision { Text("抜粋のみ").foregroundStyle(Ink.dim) }
                    if current.content == "queued" || current.content == "fetching" {
                        Text("本文を取得中…").foregroundStyle(Ink.dim).task {
                            while !Task.isCancelled {
                                do { try await Task.sleep(for: .seconds(3)) } catch { return }
                                await library.sync()
                            }
                        }
                    } else if current.revision == article.revision, let prepared = current.rss {
                        BriefView(brief: prepared)
                    } else if (current.saved && article.revision == current.revision) || current.reading?.revision == article.revision, let brief = current.reading?.brief {
                        BriefView(brief: brief)
                    }
                    let items = Dictionary(grouping: (article.inserts ?? []).enumerated(), by: { $0.element.before })
                    if article.inserts?.contains(where: { $0.kind == "photo" }) != true {
                        Media("article", id: article.id, key: article.image, maximum: 1500) { image in
                            if let image {
                                image.resizable().scaledToFit().clipShape(.rect(cornerRadius: Radius.row))
                            }
                        }.accessibilityHidden(true)
                    }
                    LazyVStack(alignment: .leading, spacing: bodySize * 1.1) {
                        ForEach(items[0] ?? [], id: \.offset) { index, item in
                            InlineMedia(article: article, index: index, item: item)
                        }
                        ForEach(Array(article.paragraphs.enumerated()), id: \.offset) { i, paragraph in
                            let language = article.codeBlocks?[String(i)]
                            let rank = article.headings?[String(i)].flatMap { (1...6).contains($0) ? $0 : nil }
                            Group {
                                if let language {
                                    ArticleCode(language: language,
                                                source: highlighted(paragraph, translated: false, highlights: current.highlights, revision: article.revision, index: i, syntax: article.syntax?[String(i)]),
                                                size: bodySize)
                                } else {
                                    VStack(alignment: .leading, spacing: Space.sm) {
                                        if let episode = article.episode, let starts = episode.starts, starts.indices.contains(i) {
                                            Button(timeLabel(starts[i]), systemImage: "play.circle") {
                                                audio.play(episode, at: starts[i])
                                            }.font(.callout.monospacedDigit()).foregroundStyle(Ink.dim)
                                        }
                                        if let video = article.video, video.starts.indices.contains(i), let url = article.url.link {
                                            let seconds = video.starts[i]
                                            Link(destination: url.appending(queryItems: [URLQueryItem(name: "t", value: "\(seconds)s")])) {
                                                Label(String(format: "%d:%02d", seconds / 60, seconds % 60), systemImage: "play.circle")
                                                    .font(.callout.monospacedDigit()).foregroundStyle(Ink.dim)
                                            }
                                        }
                                        let only = reader.translation.mode == "3" && reader.translation.lines[i] != nil
                                        Text(highlighted(reader.translation.original(paragraph, at: i), translated: only, highlights: current.highlights, revision: article.revision, index: i))
                                        if let translated = reader.translation.secondLine(i) {
                                            Text(highlighted(translated, translated: true, highlights: current.highlights, revision: article.revision, index: i))
                                                .foregroundStyle(Ink.dim)
                                        }
                                    }
                                    .font(.system(size: bodySize * (rank.map { ReaderType.headingScale[$0 - 1] } ?? 1),
                                                  weight: rank.map { $0 <= 3 ? .bold : .semibold } ?? .regular))
                                    .foregroundStyle(Ink.ink)
                                    .lineSpacing(bodySize * (rank == nil ? 0.54 : 0.2))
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
                                .contextMenu {
                                    if language == nil, reader.translation.secondLine(i) != nil {
                                        Button("訳文をハイライト") { reader.highlight(i, translated: true) }
                                        Button(shortcuts ? "原文をハイライト　H" : "原文をハイライト") { reader.highlight(i) }
                                    } else {
                                        Button(shortcuts ? "ハイライトを追加　H" : "ハイライトを追加") { reader.highlight(i) }
                                    }
                                    Button("この段落に質問") { reader.askHere(i) }
                                    if language == nil { Button("この段落を翻訳") { reader.translate("T", at: i) } }
                                    Button("この段落を Wiki に追加") {
                                        reader.panel = .note(
                                            Note(
                                                title: article.title, markdown: paragraph,
                                                citations: [article.cite(i)].compactMap { $0 }))
                                    }
                                }
                                .accessibilityAction(named: "この段落を選択") { reader.selectedParagraph = i }
                                .id(i)
                            ForEach(items[i+1] ?? [], id: \.offset) { index, item in
                                InlineMedia(article: article, index: index, item: item)
                            }
                        }
                    }.scrollTargetLayout()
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
            .onChange(of: reader.selectedParagraph) { _, next in if let next { proxy.scrollTo(next) } }
            .onAppear {
                if let target = reader.paragraph, article.paragraphs.indices.contains(target) {
                    proxy.scrollTo(target, anchor: .top)
                }
            }
            .task(id: position) {
                guard let position, article.revision == current.revision else { return }
                reader.paragraph = position
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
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
        TranslationMenu()
        IconButton("AI に質問", "sparkles", key: "A") { reader.askHere() }
        Button {
            reader.panel = .note(
                Note(
                    title: article.title, markdown: selected?.quote ?? article.title,
                    citations: [selected ?? article.cite(0)].compactMap { $0 }))
        } label: {
            VStack(spacing: 1) {
                Image(systemName: "book.closed").font(.body.weight(.medium))
                Text("Wiki").font(.caption2)
            }
            .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
        }.buttonStyle(.plain).help("Wiki に追加").accessibilityLabel("Wiki に追加")
        if let url = article.url.link {
            Link(destination: url) {
                Image(systemName: "arrow.up.right.square")
                    .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("原文を開く").help("原文を開く")
        }
        Menu {
            Button(shortcuts ? "ハイライトを追加　H" : "ハイライトを追加", systemImage: "highlighter") { reader.highlight() }
            if let url = article.url.link { ShareLink(item: url) }
            Button(current.read ? "未読に戻す" : "既読にする") { reader.perform("m") }
            Button(current.saveNote != nil ? "保存メモを編集" : (current.saved || current.reading?.archivedAt != nil ? "保存メモを追加" : "メモを付けてあとで読む"), systemImage: "square.and.pencil") {
                note = current.saveNote ?? ""
                editingNote = true
            }
            Button("タグを編集") { reader.panel = .tags(current) }
            if current.revision == article.revision {
                Section {
                    if article.episode == nil, article.url.link != nil {
                        Button("本文を再取得", systemImage: "arrow.clockwise") { reader.refreshArticle(.extract) }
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
                        if !current.saved && current.reading?.archivedAt == nil {
                            edits.append(Change(target: current.id, field: "saved", value: .flag(true), base: current.version))
                        }
                        if note.trimmed != (current.saveNote ?? "") {
                            edits.append(Change(target: current.id, field: "saveNote", value: .text(note.trimmed), base: current.version))
                        }
                        if !edits.isEmpty { library.enqueue(edits) }
                        editingNote = false
                    }.disabled(note.utf16.count > 1000).buttonStyle(.borderedProminent)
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

private func timeLabel(_ seconds: Int) -> String {
    String(format: "%d:%02d", seconds / 60, seconds % 60)
}

@MainActor @Observable private final class EpisodeAudio {
    private let player = AVPlayer()
    var second = 0
    var length = 0
    var speed: Float = 1 {
        didSet { if active { player.rate = speed } }
    }
    var active = false
    var failed = false
    var loaded: Bool { player.currentItem != nil }
    func play(_ episode: Episode, at second: Int) {
        guard let url = episode.audio.link, url.scheme == "https" else { failed = true; return }
        if !loaded || failed {
            player.replaceCurrentItem(with: AVPlayerItem(url: url))
            failed = false
        }
        seek(second)
        player.rate = speed
        active = true
    }
    func seek(_ value: Int) {
        second = min(max(0, value), length > 0 ? length : 604800)
        if loaded { player.seek(to: CMTime(seconds: Double(second), preferredTimescale: 600)) }
    }
    func pause() {
        player.pause()
        active = false
    }
    func tick() {
        guard let item = player.currentItem else { return }
        if item.status == .failed { failed = true; pause(); return }
        guard item.status == .readyToPlay else { return }
        let t = item.currentTime().seconds, d = item.duration.seconds
        if d.isFinite, d > 0 { length = Int(min(d, 604800)) }
        if t.isFinite, t >= 0 { second = Int(min(t, 604800)) }
        if player.rate == 0 { active = false }
    }
}

private struct ListeningControls: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let article, current: Article
    let episode: Episode
    @Bindable var audio: EpisodeAudio
    @State private var lastSent = 0
    @State private var drag: Double?
    private var busy: Bool { ["queued", "running"].contains(current.speech ?? "") }
    private var index: Int { episode.starts?.lastIndex(where: { $0 <= audio.second }) ?? 0 }
    private func save() {
        guard audio.second != lastSent, current.episode?.audio == episode.audio else { return }
        lastSent = audio.second
        library.update(current, "played", .seconds(lastSent))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            if audio.length > 0 {
                Slider(value: Binding(get: { drag ?? Double(min(audio.second, audio.length)) }, set: { drag = $0 }),
                       in: 0...Double(audio.length), onEditingChanged: { editing in
                    if !editing, let value = drag { audio.seek(Int(value)); drag = nil; save() }
                }).accessibilityLabel("再生位置")
            }
            HStack {
                Text(timeLabel(drag.map { Int($0) } ?? audio.second))
                Spacer()
                if audio.length > 0 { Text(timeLabel(audio.length)) }
            }.font(.caption.monospacedDigit()).foregroundStyle(Ink.dim)
            HStack(spacing: Space.md) {
                Spacer()
                Button("10秒戻る", systemImage: "gobackward.10") { audio.seek(audio.second - 10); save() }
                Button(audio.active ? "一時停止" : "再生", systemImage: audio.active ? "pause.circle.fill" : "play.circle.fill") {
                    if audio.active { audio.pause(); save() }
                    else { audio.play(episode, at: audio.length > 0 && audio.second >= audio.length ? 0 : audio.second) }
                }.font(.largeTitle)
                Button("30秒進む", systemImage: "goforward.30") { audio.seek(audio.second + 30); save() }
                Spacer()
            }.font(.title2).labelStyle(.iconOnly).buttonStyle(.plain)
            if audio.failed { Text("音声を再生できませんでした") }
            HStack {
                Menu(String(format: "%g×", audio.speed)) {
                    ForEach([Float(0.8), 1, 1.25, 1.5, 1.75, 2], id: \.self) { rate in
                        Button(String(format: "%g×", rate)) { audio.speed = rate }
                    }
                }.fixedSize()
                Button("クリップ") { reader.highlight(index, seconds: audio.second) }
                Button("ここを質問") {
                    guard article.paragraphs.indices.contains(index) else { return }
                    reader.panel = .chat(Discussion(title: article.title, ids: [article.id],
                        selection: article.paragraphs[index], revision: article.revision, paragraph: index))
                }.disabled(episode.starts?.isEmpty != false)
            }.buttonStyle(.borderless)
            let brief = current.rss ?? current.reading?.brief
            if let chapters = episode.chapters ?? brief?.chapters, !chapters.isEmpty {
                DisclosureGroup("チャプター") {
                    ForEach(Array(chapters.enumerated()), id: \.offset) { _, chapter in
                        Button(timeLabel(chapter.start) + "　" + chapter.title) { audio.play(episode, at: chapter.start) }
                    }
                }
            }
            if let text = episode.description { DisclosureGroup("番組説明") { Text(text) } }
            if busy { ProgressView("書き起こし中") }
            else if episode.starts == nil {
                if current.speech == "failed" { Text("書き起こしを取得できませんでした") }
                Button(episode.transcriptUrl == nil ? "音声を書き起こす" : "書き起こしを取得") {
                    reader.refreshArticle(.transcribe)
                }.disabled(reader.refreshingArticle || article.revision != current.revision || ["queued","fetching"].contains(current.content ?? ""))
            }
        }.font(.callout).padding(Space.lg)
            .background(Ink.list, in: .rect(cornerRadius: Radius.row))
            .onAppear {
                audio.length = episode.duration ?? 0
                lastSent = current.played ?? 0
                audio.second = lastSent
            }
            .task(id: busy) {
                while busy && !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(4)) } catch { return }
                    await library.sync()
                }
            }
            .task {
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(1)) } catch { return }
                    if audio.active {
                        audio.tick()
                        if !audio.active || abs(audio.second - lastSent) >= 30 { save() }
                    }
                }
            }
            .onDisappear { audio.pause(); save() }
    }
}
