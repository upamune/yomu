import Foundation
import Testing

@testable import ReaderKit

@Test func opmlByteLimits() async throws {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: file) }
    try Data(repeating: 65, count: BoundedInput.opmlBytes).write(to: file)
    let text = try await BoundedInput.opml(file)
    #expect(text.utf8.count == BoundedInput.opmlBytes)
    try Data(repeating: 65, count: BoundedInput.opmlBytes + 1).write(to: file)
    await #expect(throws: BoundedInput.Rejected.self) { try await BoundedInput.opml(file) }
}

@Test func sharedTextAndInboxLimits() throws {
    let fm = FileManager.default
    let group = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at: group, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: group) }
    let file = group.appendingPathComponent("input.txt")
    for text in ["https://user@example.org/post", "https://example.org/" + String(repeating: "あ", count: 1500),
        "https://example.org/ " + String(repeating: "a", count: BoundedInput.shareBytes)] {
        try Data(text.utf8).write(to: file)
        #expect(throws: BoundedInput.Rejected.self) { try BoundedInput.enqueue(file, in: group) }
    }
    try Data("記事 https://example.org/post".utf8).write(to: file)
    #expect(try BoundedInput.sharedURL(file).absoluteString == "https://example.org/post")
    for _ in 0..<BoundedInput.inboxLimit { try BoundedInput.enqueue(file, in: group) }
    #expect(throws: BoundedInput.Rejected.self) { try BoundedInput.enqueue(file, in: group) }
    let files = try fm.contentsOfDirectory(at: group, includingPropertiesForKeys: nil).filter { $0.pathExtension == "yomu" }
    #expect(files.count == BoundedInput.inboxLimit)
    #expect(try BoundedInput.sharedURL(files[0]).absoluteString == "https://example.org/post")
}
