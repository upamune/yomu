import Foundation

enum BoundedInput {
    static let opmlBytes = 2 * 1024 * 1024
    static let shareBytes = 8 * 1024
    static let inboxLimit = 32

    enum Rejected: LocalizedError {
        case tooLarge, invalid, full
        var errorDescription: String? {
            switch self {
            case .tooLarge: "読み込めるファイルサイズを超えています。"
            case .invalid: "ファイルの形式を確認してください。"
            case .full: "共有した記事が上限に達しました。yomu で受け取ってください。"
            }
        }
    }

    static func read(_ file: URL, limit: Int) throws -> String {
        let info = try file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard info.isRegularFile == true else { throw Rejected.invalid }
        guard (info.fileSize ?? 0) <= limit else { throw Rejected.tooLarge }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        var data = Data()
        while let chunk = try handle.read(upToCount: min(65536, limit + 1 - data.count)), !chunk.isEmpty {
            data.append(chunk)
            guard data.count <= limit else { throw Rejected.tooLarge }
        }
        guard let string = String(data: data, encoding: .utf8) else { throw Rejected.invalid }
        return string
    }

    static func opml(_ file: URL) async throws -> String {
        try await Task.detached(priority: .userInitiated) {
            let active = file.startAccessingSecurityScopedResource()
            defer { if active { file.stopAccessingSecurityScopedResource() } }
            return try read(file, limit: opmlBytes)
        }.value
    }

    static func sharedURL(_ file: URL) throws -> URL {
        let text = try read(file, limit: shareBytes)
        for word in text.split(whereSeparator: \.isWhitespace) {
            guard let url = URL(string: String(word)), ["http", "https"].contains(url.scheme?.lowercased()),
                url.host != nil, url.user == nil, url.password == nil
            else { continue }
            guard url.absoluteString.utf8.count <= shareBytes else { throw Rejected.tooLarge }
            return url
        }
        throw Rejected.invalid
    }

    static func enqueue(_ file: URL, in group: URL) throws {
        let url = try sharedURL(file)
        // Serialize the count and publish across concurrent share extensions.
        let lock = open(group.appendingPathComponent(".yomu-inbox-lock").path, O_CREAT | O_RDWR, 0o600)
        guard lock >= 0 else { throw Rejected.invalid }
        defer { close(lock) }
        guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw Rejected.invalid }
        let files = try FileManager.default.contentsOfDirectory(at: group, includingPropertiesForKeys: nil)
        guard files.lazy.filter({ $0.pathExtension == "yomu" }).prefix(inboxLimit).count < inboxLimit
        else { throw Rejected.full }
        let target = group.appendingPathComponent(UUID().uuidString + ".yomu")
        try Data(url.absoluteString.utf8).write(to: target, options: [.atomic, .completeFileProtection])
    }
}
