import UIKit
import UniformTypeIdentifiers

final class ShareController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        for type in [UTType.url.identifier, UTType.plainText.identifier] {
            guard let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(type) }) else { continue }
            // Read the temporary representation before the provider removes it.
            provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] file, _ in
                do {
                    guard let file, let group = FileManager.default.containerURL(
                        forSecurityApplicationGroupIdentifier: "group.app.upamune.yomu")
                    else { throw BoundedInput.Rejected.invalid }
                    try BoundedInput.enqueue(file, in: group)
                    Task { @MainActor in self?.extensionContext?.completeRequest(returningItems: nil) }
                } catch {
                    Task { @MainActor in self?.extensionContext?.cancelRequest(withError: error) }
                }
            }
            return
        }
        extensionContext?.cancelRequest(withError: BoundedInput.Rejected.invalid)
    }
}
