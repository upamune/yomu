import UIKit
import UniformTypeIdentifiers

final class ShareController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        for type in [UTType.url.identifier, UTType.plainText.identifier] {
            if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(type) }) {
                provider.loadItem(forTypeIdentifier: type) { [weak self] item, _ in
                    let url =
                        (item as? URL)
                        ?? (item as? String)?.split(whereSeparator: \.isWhitespace)
                        .compactMap { URL(string: String($0)) }.first { ["http", "https"].contains($0.scheme) }
                    Task { @MainActor in self?.enqueue(url) }
                }
                return
            }
        }
        enqueue(nil)
    }

    private func enqueue(_ url: URL?) {
        guard let url, ["https", "http"].contains(url.scheme), url.host != nil,
            url.user == nil, url.password == nil,
            let group = FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: "group.app.upamune.yomu")
        else {
            fail()
            return
        }
        do {
            let file = group.appendingPathComponent(UUID().uuidString + ".yomu")
            try Data(url.absoluteString.utf8).write(to: file, options: [.atomic, .completeFileProtection])
            extensionContext?.completeRequest(returningItems: nil)
        } catch { fail() }
    }

    private func fail() {
        extensionContext?.cancelRequest(
            withError: NSError(
                domain: "yomu.share", code: 1,
                userInfo: [NSLocalizedDescriptionKey: "共有する URL を確認してください。"]))
    }
}
