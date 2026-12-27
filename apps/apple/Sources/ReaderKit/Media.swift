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

    func thumbnail(key: String, maximum: Int, load: @escaping @Sendable () async throws -> Data) async -> CGImage? {
        let id = "\(maximum):\(key)"
        let name = id as NSString
        if let hit = cache.object(forKey: name) { return hit }
        if let retry = misses.object(forKey: name), retry.timeIntervalSinceNow > 0 { return nil }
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
    private let path: String
    private let imageKey: String?
    private let maximum: Int
    private let content: (Image?) -> Content

    init(_ kind: String, id: String, key: String?, maximum: Int, @ViewBuilder content: @escaping (Image?) -> Content)
    {
        self.path = "/v1/media/\(kind)/" + (id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")
        self.imageKey = key
        self.maximum = maximum
        self.content = content
    }

    var body: some View {
        content(image.map { Image(decorative: $0, scale: 2) })
            .task(id: path + (imageKey ?? "")) {
                image = nil
                guard let imageKey, let api = try? library.api else { return }
                let result = await library.images.thumbnail(key: path + ":" + imageKey, maximum: maximum) { [path] in
                    try await api.load(path)
                }
                if !Task.isCancelled { image = result }
            }
    }
}
