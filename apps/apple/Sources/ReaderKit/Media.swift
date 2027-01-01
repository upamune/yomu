import ImageIO
import SwiftUI

/// One download per image across the sidebar, headline list and open article.
/// Failed downloads cool down briefly so scrolling past a missing favicon is cheap.
@MainActor
final class ReaderImages {
    private let cache = NSCache<NSString, CGImage>()
    private let misses = NSCache<NSString, NSDate>()
    private var pending = [String: Task<CGImage?, Never>]()

    init() {
        cache.totalCostLimit = 32 * 1024 * 1024
        misses.countLimit = 512
    }

    func removeAllObjects() {
        for task in pending.values { task.cancel() }
        pending.removeAll()
        cache.removeAllObjects()
        misses.removeAllObjects()
    }

    func thumbnail(key: String, maximum: Int, retry: Bool = false, load: @escaping @Sendable () async throws -> Data) async -> CGImage? {
        let id = "\(maximum):\(key)"
        let name = id as NSString
        if let hit = cache.object(forKey: name) { return hit }
        if !retry, let until = misses.object(forKey: name), until.timeIntervalSinceNow > 0 { return nil }
        if let ongoing = pending[id] { return await ongoing.value }

        let work = Task.detached(priority: .utility) { () -> CGImage? in
            guard !Task.isCancelled, let data = try? await load(), !Task.isCancelled,
                let source = CGImageSourceCreateWithData(data as CFData, nil)
            else { return nil }
            return CGImageSourceCreateThumbnailAtIndex(
                source, 0,
                [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: maximum,
                ] as CFDictionary)
        }
        pending[id] = work
        let image = await work.value
        // A logout may have cancelled this work and a new session may already own this key.
        guard !work.isCancelled else { return nil }
        pending[id] = nil
        if let image {
            misses.removeObject(forKey: name)
            cache.setObject(image, forKey: name, cost: image.bytesPerRow * image.height)
        } else {
            misses.setObject(NSDate(timeIntervalSinceNow: 30), forKey: name)
        }
        return image
    }
}

/// Feed-supplied URLs must never be requested directly from the reader's network.
struct Media<Content: View>: View {
    @Environment(Library.self) private var library
    @State private var image: CGImage?
    @State private var failed = false
    @State private var attempt = 0
    private let imageRetry: Int?
    private let path: String
    private let imageKey: String?
    private let maximum: Int
    private let content: (Image?) -> Content

    init(_ kind: String, id: String, key: String?, maximum: Int, imageRetry: Int? = nil, @ViewBuilder content: @escaping (Image?) -> Content)
    {
        self.path = "/v1/media/\(kind)/" + (id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")
        self.imageKey = key
        self.maximum = maximum
        self.imageRetry = imageRetry
        self.content = content
    }

    var body: some View {
        content(image.map { Image(decorative: $0, scale: 2) })
            .overlay {
                if failed, imageRetry != nil {
                    Button {
                        attempt += 1
                    } label: {
                        Label("画像を再読み込み", systemImage: "arrow.clockwise")
                            .font(.callout).frame(maxWidth: .infinity, maxHeight: .infinity)
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
            .onChange(of: imageRetry) {
                if failed { attempt += 1 }
            }
            .task(id: "\(path):\(imageKey ?? ""):\(attempt)") {
                failed = false
                image = nil
                guard let imageKey, let api = try? library.api else { return }
                let result = await library.images.thumbnail(key: path + ":" + imageKey, maximum: maximum, retry: attempt > 0) { [path] in
                    try await api.load(path)
                }
                guard !Task.isCancelled else { return }
                image = result
                failed = result == nil
            }
    }
}

struct ReaderPhoto: View {
    @Environment(Reader.self) private var reader
    let kind: String
    let id: String
    let key: String?
    var label = ""

    var body: some View {
        Media(kind, id: id, key: key, maximum: 1500, imageRetry: reader.imageRetry) { image in
            Color.secondary.opacity(0.06).aspectRatio(1.6, contentMode: .fit)
                .overlay { image?.resizable().scaledToFit() }
                .clipShape(.rect(cornerRadius: Radius.row))
                .accessibilityLabel(label)
                .accessibilityHidden(label.isEmpty)
        }
    }
}

struct InlineMedia: View {
    let article: Article
    let index: Int
    let item: ArticleInsert

    var body: some View {
        if item.kind == "photo" {
            VStack(alignment: .leading, spacing: Space.sm) {
                ReaderPhoto(kind: "inline/\(article.revision)/\(index)", id: article.id, key: item.url, label: item.label)
                Text(item.caption?.isEmpty == false ? item.caption ?? "" : item.label)
                    .font(.caption).foregroundStyle(Ink.dim)
            }
        } else {
            DisclosureGroup {
                ForEach(Array((item.lines ?? []).enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: Space.md) {
                        if item.kind == "transcript", let range = line.range(of: #"^(?:\d{1,2}:)?\d{1,2}:\d{2}\s+"#, options: .regularExpression) {
                            Text(String(line[range])).monospacedDigit().foregroundStyle(Ink.dim)
                            Text(String(line[range.upperBound...]))
                        } else {
                            Text(line)
                        }
                    }.font(.callout).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, Space.xs)
                }
            } label: {
                if item.kind == "transcript" {
                    Label(item.label.isEmpty ? "字幕" : "字幕　" + item.label, systemImage: "captions.bubble")
                } else {
                    Text(item.label.isEmpty ? "詳細" : item.label)
                }
            }
        }
    }
}
