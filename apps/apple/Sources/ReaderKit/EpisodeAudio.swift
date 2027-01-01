import AVFoundation
import SwiftUI

func timeLabel(_ seconds: Int) -> String {
    if seconds >= 3600 {
        return String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
    }
    return String(format: "%d:%02d", seconds / 60, seconds % 60)
}

@MainActor @Observable final class EpisodeAudio {
    private let player = AVPlayer()
    private var clock: Task<Void, Never>?
    private(set) var item: Article?
    private(set) var second = 0
    private(set) var length = 0
    private(set) var active = false
    private(set) var failed = false
    var speed: Float = 1 {
        didSet { if active { player.rate = speed } }
    }

    func owns(_ article: Article) -> Bool {
        item?.id == article.id && item?.episode?.audio == article.episode?.audio
    }

    func receive(_ article: Article?) {
        guard let article, owns(article) else { stop(); return }
        let changed = item?.played != article.played
        item = article
        if !active, changed { seek(article.played ?? 0) }
    }

    func save(in library: Library) {
        guard let item, item.played ?? 0 != second else { return }
        library.update(item, "played", .seconds(second))
        self.item?.played = second
    }

    func toggle(_ article: Article, in library: Library) {
        if owns(article), active {
            pause()
            save(in: library)
        } else {
            let at = owns(article) ? second : (article.played ?? 0)
            play(article, at: at, in: library)
        }
    }

    func play(_ article: Article, at position: Int, in library: Library) {
        guard let episode = article.episode, let url = episode.audio.link, url.scheme == "https" else {
            library.notice = "音声を再生できませんでした"
            return
        }
        if !owns(article) || failed {
            save(in: library)
            stop()
            item = article
            length = episode.duration ?? 0
            player.replaceCurrentItem(with: AVPlayerItem(url: url))
        }
        seek(position)
        player.rate = speed
        active = true
        clock?.cancel()
        clock = Task { [weak self, weak library] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
                guard let self, let library else { return }
                self.tick(in: library)
            }
        }
    }

    func move(_ article: Article, to value: Int, in library: Library) {
        if owns(article) {
            seek(value)
            save(in: library)
        } else {
            let limit = article.episode?.duration ?? 604800
            library.update(article, "played", .seconds(min(max(0, value), limit)))
        }
    }

    private func seek(_ value: Int) {
        second = min(max(0, value), length > 0 ? length : 604800)
        player.seek(to: CMTime(seconds: Double(second), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    private func pause() {
        clock?.cancel()
        clock = nil
        player.pause()
        active = false
    }

    func stop() {
        pause()
        player.replaceCurrentItem(with: nil)
        item = nil
        failed = false
        second = 0
        length = 0
    }

    private func tick(in library: Library) {
        guard let current = player.currentItem else { return }
        if current.status == .failed { failed = true; pause(); return }
        guard current.status == .readyToPlay else { return }
        let t = current.currentTime().seconds, d = current.duration.seconds
        if d.isFinite, d > 0 { length = Int(min(d.rounded(.up), 604800)) }
        if t.isFinite, t >= 0 { second = Int(min(t, 604800)) }
        if player.rate == 0 {
            pause()
            if d.isFinite, d > 0, t >= d - 0.1 { seek(0) }
        }
        if !active || abs(second - (item?.played ?? 0)) >= 30 { save(in: library) }
    }
}

struct EpisodeMiniPlayer: View {
    @Environment(Reader.self) private var reader
    @Environment(Library.self) private var library
    private var audio: EpisodeAudio { library.audio }

    var body: some View {
        if let item = audio.item, reader.pinned?.id != item.id {
            HStack(spacing: Space.sm) {
                Button { reader.select(item, exact: true) } label: {
                    VStack(alignment: .leading, spacing: Space.micro) {
                        Text(item.title).font(.subheadline.bold()).lineLimit(1)
                        Text(timeLabel(audio.second)).font(.caption.monospacedDigit()).foregroundStyle(Ink.dim)
                    }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                EpisodeTransport(article: item, second: audio.second, compact: true)
                Button { audio.save(in: library); audio.stop() } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel("再生を終了")
            }
            .buttonStyle(.plain).padding(.horizontal, Space.md).padding(.vertical, Space.tight)
            .background(.regularMaterial).overlay(alignment: .top) { Divider() }
        }
    }
}

private struct EpisodeTransport: View {
    @Environment(Library.self) private var library
    let article: Article
    let second: Int
    let compact: Bool
    private var audio: EpisodeAudio { library.audio }
    private var playing: Bool { audio.owns(article) && audio.active }

    var body: some View {
        HStack(spacing: compact ? 0 : Space.xl) {
            Button { audio.move(article, to: second - 10, in: library) } label: {
                Image(systemName: "gobackward.10").frame(width: 44, height: 44)
            }.accessibilityLabel("10秒戻る")
            Button { audio.toggle(article, in: library) } label: {
                Image(systemName: playing ? "pause.circle.fill" : "play.circle.fill")
                    .font(.system(size: compact ? 30 : 66)).frame(minWidth: 44, minHeight: 44)
            }.accessibilityLabel(playing ? "一時停止" : "再生")
            Button { audio.move(article, to: second + 30, in: library) } label: {
                Image(systemName: "goforward.30").frame(width: 44, height: 44)
            }.accessibilityLabel("30秒進む")
        }.font(compact ? .title3 : .title).buttonStyle(.plain).foregroundStyle(Ink.ink)
    }
}

struct ListeningControls: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let article, current: Article
    let episode: Episode
    let audio: EpisodeAudio
    @State private var drag: Double?
    @State private var expandedChapters = false
    private var chapters: [PodcastChapter] {
        episode.chapters ?? (current.rss ?? current.reading?.brief)?.chapters ?? []
    }
    private var chapter: Int { chapters.lastIndex(where: { $0.start <= second }) ?? -1 }
    private func jump(_ i: Int) {
        guard chapters.indices.contains(i) else { return }
        audio.play(article, at: chapters[i].start, in: library)
    }
    private var chapterBar: some View {
        let i = chapter
        return HStack(spacing: Space.sm) {
            Button { jump(i - 1) } label: {
                Image(systemName: "chevron.left").frame(width: 44, height: 44)
            }.accessibilityLabel("前のチャプター").disabled(i <= 0)
            Button { expandedChapters.toggle() } label: {
                VStack(spacing: Space.xs) {
                    Text(i < 0 ? "全 \(chapters.count) 章" : "\(i + 1) / \(chapters.count)")
                        .font(.caption.monospacedDigit()).foregroundStyle(Ink.dim)
                    Text(i < 0 ? "チャプター" : chapters[i].title).lineLimit(1).foregroundStyle(Ink.link)
                }.frame(maxWidth: .infinity, minHeight: 44)
            }.accessibilityHint("チャプター一覧")
            Button { jump(i + 1) } label: {
                Image(systemName: "chevron.right").frame(width: 44, height: 44)
            }.accessibilityLabel("次のチャプター").disabled(i + 1 >= chapters.count)
        }.buttonStyle(.borderless).tint(Ink.soft)
    }
    private func showNotes(_ text: String) -> some View {
        var value = AttributedString(text)
        for link in episode.noteLinks?["0"] ?? [] {
            if let (range, url) = link.target(in: text), let bounds = Range(range, in: value) {
                value[bounds].link = url
            }
        }
        return Text(value).textSelection(.enabled).tint(Ink.link)
            .environment(\.openURL, OpenURLAction { url in
                guard let seconds = EpisodeLink.time(url) else { return .systemAction }
                audio.play(article, at: seconds, in: library)
                return .handled
            })
    }
    private var busy: Bool { ["queued", "running"].contains(current.speech ?? "") }
    private var second: Int { audio.owns(article) ? audio.second : (current.played ?? 0) }
    private var length: Int { audio.owns(article) ? audio.length : (episode.duration ?? 0) }
    private var index: Int { episode.starts?.lastIndex(where: { $0 <= second }) ?? 0 }

    private var cover: some View {
        ZStack {
            Ink.rail
            Image(systemName: "waveform").font(.system(size: 56)).foregroundStyle(Ink.dim)
            Media("article", id: article.id, key: article.image, maximum: 900) { image in
                if let image { image.resizable().scaledToFill() }
            }
        }.frame(width: 192, height: 192).clipShape(.rect(cornerRadius: Radius.row))
            .shadow(color: .black.opacity(0.12), radius: 10, y: 4).accessibilityHidden(true)
    }

    private var transport: some View {
        VStack(spacing: Space.md) {
            Text(article.title).font(.title2.bold()).multilineTextAlignment(.center).textSelection(.enabled)
            Text(article.source).foregroundStyle(Ink.dim)
            if !chapters.isEmpty { chapterBar }
            VStack(spacing: Space.xs) {
                Slider(value: Binding(get: { drag ?? Double(min(second, length)) }, set: { drag = $0 }),
                       in: 0...Double(max(length, 1)), onEditingChanged: { editing in
                    if !editing, let value = drag {
                        audio.move(current, to: Int(value), in: library)
                        drag = nil
                    }
                }).accessibilityLabel("再生位置").disabled(length == 0).tint(Ink.ink)
                HStack {
                    let shown = drag.map { Int($0) } ?? second
                    Text(timeLabel(shown))
                    Spacer()
                    if length > 0 { Text("−" + timeLabel(max(0, length - shown))) }
                }.font(.caption.monospacedDigit()).foregroundStyle(Ink.dim)
            }
            EpisodeTransport(article: current, second: second, compact: false)
            if audio.owns(article), audio.failed { Text("音声を再生できませんでした") }
            HStack(spacing: Space.lg) {
                Menu(String(format: "%g×", audio.speed)) {
                    ForEach([Float(0.8), 1, 1.25, 1.5, 1.75, 2], id: \.self) { rate in
                        Button(String(format: "%g×", rate)) { audio.speed = rate }
                    }
                }.fixedSize()
                Button("クリップ") { reader.highlight(index, seconds: second) }
                Button("ここを質問") {
                    guard article.paragraphs.indices.contains(index) else { return }
                    reader.panel = .chat(Discussion(title: article.title, ids: [article.id],
                        selection: article.paragraphs[index], revision: article.revision, paragraph: index))
                }.disabled(episode.starts?.isEmpty != false)
            }.buttonStyle(.borderless).tint(Ink.soft)

        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Space.xxl) {
                    cover
                    transport.frame(minWidth: 290)
                }
                VStack(spacing: Space.xl) {
                    cover
                    transport
                }
            }.frame(maxWidth: .infinity)
            if !chapters.isEmpty {
                let active = chapter
                DisclosureGroup("チャプター", isExpanded: $expandedChapters) {
                    ForEach(Array(chapters.enumerated()), id: \.offset) { i, entry in
                        Button { jump(i) } label: {
                            HStack(spacing: Space.md) {
                                Text(timeLabel(entry.start)).font(.callout.monospacedDigit()).frame(minWidth: 62, alignment: .leading)
                                Text(entry.title).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                                if i == active { Image(systemName: "waveform").accessibilityLabel("現在のチャプター") }
                            }.padding(.horizontal, Space.sm).frame(minHeight: 44)
                                .background(i == active ? Ink.focus : Color.clear, in: RoundedRectangle(cornerRadius: Radius.control))
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain).foregroundStyle(i == active ? Ink.link : Ink.soft)
                    }
                }
            }
            if let text = episode.description { DisclosureGroup("番組説明") { showNotes(text) } }
            if busy {
                if let done = current.speechSeconds, let total = episode.duration, total > 0 {
                    ProgressView(value: Double(min(done, total)), total: Double(total)) {
                        Text("書き起こし中　\(timeLabel(done)) / \(timeLabel(total))").monospacedDigit()
                    }
                } else {
                    ProgressView(current.speechSeconds.map { "書き起こし中　" + timeLabel($0) } ?? "書き起こしを準備中")
                }
            }
            else if episode.starts == nil {
                if current.speech == "failed" { Text("書き起こしを取得できませんでした") }
                Button(episode.transcriptUrl == nil ? "音声を書き起こす" : "書き起こしを取得") {
                    reader.refreshArticle(.transcribe)
                }.disabled(reader.refreshingArticle || article.revision != current.revision || ["queued","fetching"].contains(current.content ?? ""))
            }
        }.font(.callout)
            .task(id: busy) {
                while busy && !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(4)) } catch { return }
                    await library.sync()
                }
            }
    }
}
