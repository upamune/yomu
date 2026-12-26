import SwiftUI
import UniformTypeIdentifiers

struct MarkdownFolder: FileDocument {
    static var readableContentTypes: [UTType] { [.folder] }
    let files: [String: String]

    init(files: [String: String]) throws {
        guard files.keys.allSatisfy(Self.safePath) else { throw Problem("書き出し先のパスが不正です。") }
        self.files = files
    }

    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        let root = FileWrapper(directoryWithFileWrappers: [:])
        for (path, body) in files {
            let parts = path.components(separatedBy: "/")
            var directory = root
            for part in parts.dropLast() {
                if let folder = directory.fileWrappers?[part] {
                    guard folder.isDirectory else { throw Problem("書き出し先が重複しています。") }
                    directory = folder
                } else {
                    let folder = FileWrapper(directoryWithFileWrappers: [:])
                    folder.preferredFilename = part
                    directory.addFileWrapper(folder)
                    directory = folder
                }
            }
            guard let file = parts.last else { throw Problem("ファイル名がありません。") }
            directory.addRegularFile(withContents: Data(body.utf8), preferredFilename: file)
        }
        return root
    }

    static func safePath(_ path: String) -> Bool {
        path.hasSuffix(".md")
            && path.components(separatedBy: "/").allSatisfy { part in
                !part.isEmpty && part != "." && part != ".." && !part.contains(where: { ":\\\u{0}".contains($0) })
            }
    }
}

#if os(macOS)
    struct LocalEdits: View {
        struct Edit: Identifiable {
            let note: Note
            var id: String { note.title }
        }
        @Environment(Reader.self) var reader
        @Environment(Library.self) var library
        @Environment(\.scenePhase) private var phase
        @State private var folder: URL?
        @State private var differences: [Edit] = []
        @State private var loaded = false

        var body: some View {
            Form {
                Section("書き出したフォルダを選択") {
                    Button("フォルダを選択…") {
                        let panel = NSOpenPanel()
                        panel.canChooseDirectories = true
                        panel.canChooseFiles = false
                        panel.allowsMultipleSelection = false
                        if panel.runModal() == .OK {
                            folder = panel.url
                            scan()
                        }
                    }
                    if let folder {
                        Text(folder.lastPathComponent).font(.caption)
                        Button("再比較") { scan() }
                    }
                }
                Section {
                    if loaded && differences.isEmpty { Text("変更はありません。").foregroundStyle(.secondary) }
                    ForEach(differences) { edit in
                        Button(edit.note.title) { reader.panel = .note(edit.note) }
                    }
                } header: {
                    Text("外部編集の候補")
                } footer: {
                    Text("wiki/topics の Markdown ファイルを比較します。出典を引き継ぎ、承認された変更だけを反映します。")
                }
            }
            .onChange(of: phase) { _, phase in if phase == .active { scan() } }
        }

        private func scan() {
            guard let folder else { return }
            let scoped = folder.startAccessingSecurityScopedResource()
            defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
            do {
                let directory = folder.appending(path: "wiki/topics").resolvingSymlinksInPath()
                let base = folder.resolvingSymlinksInPath().path
                guard directory.path.hasPrefix(base + "/") else { throw Problem("フォルダの外側にはアクセスできません。") }
                let urls = try FileManager.default.contentsOfDirectory(
                    at: directory, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
                    options: .skipsHiddenFiles)
                differences = try urls.filter { $0.pathExtension == "md" }.compactMap { url in
                    guard url.resolvingSymlinksInPath().deletingLastPathComponent().path == directory.path else {
                        return nil
                    }
                    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                    guard info.isRegularFile == true, (info.fileSize ?? 0) <= 2_000_000 else { return nil }
                    let title = url.deletingPathExtension().lastPathComponent
                    let page = library.state.pages.first { $0.title == title }
                    let data = try String(contentsOf: url, encoding: .utf8)
                    let stripped = data.split(separator: "\n", omittingEmptySubsequences: false)
                        .filter { !($0.hasPrefix("[^") && $0.contains("](../../raw/")) }.joined(separator: "\n")
                        .trimmed
                    if page?.markdown.trimmed == stripped { return nil }
                    return Edit(
                        note: Note(title: title, markdown: stripped, citations: page?.citations ?? [], page: page))
                }
                loaded = true
            } catch { library.notice = error.localizedDescription }
        }
    }
#endif
