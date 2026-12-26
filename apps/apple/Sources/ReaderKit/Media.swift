import ImageIO
import SwiftUI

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
                guard let imageKey else { return }
                let cacheKey = "\(maximum):\(path):\(imageKey)" as NSString
                if let cached = library.images.object(forKey: cacheKey) {
                    image = cached
                    return
                }
                guard let data = try? await library.api.load(path), !Task.isCancelled,
                    let source = CGImageSourceCreateWithData(data as CFData, nil),
                    let thumbnail = CGImageSourceCreateThumbnailAtIndex(
                        source, 0,
                        [
                            kCGImageSourceCreateThumbnailFromImageAlways: true,
                            kCGImageSourceCreateThumbnailWithTransform: true,
                            kCGImageSourceThumbnailMaxPixelSize: maximum,
                        ] as CFDictionary)
                else { return }
                library.images.setObject(thumbnail, forKey: cacheKey, cost: thumbnail.bytesPerRow * thumbnail.height)
                image = thumbnail
            }
    }
}
