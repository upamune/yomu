import SwiftUI

public struct ReaderWindow: View {
    @Environment(\.scenePhase) private var phase
    @State private var library = Library.shared
    private let articleID: String?

    public init(articleID: String? = nil) { self.articleID = articleID }

    public var body: some View {
        Group {
            if let session = library.session {
                Workspace(library: library, articleID: articleID).id(session.deviceId)
            } else {
                Registration()
            }
        }
        .environment(library)
        .alert("yomu", isPresented: Binding(get: { library.notice != nil }, set: { if !$0 { library.notice = nil } }))
        {
            Button("閉じる", role: .cancel) {}
        } message: {
            Text(library.notice ?? "")
        }
        .task(id: phase) {
            while phase == .active && !Task.isCancelled {
                await library.sync()
                do { try await Task.sleep(for: .seconds(60)) } catch { break }
            }
        }
    }
}

private struct Registration: View {
    @Environment(Library.self) var library
    @State private var host = ""
    @State private var code = ""
    #if os(macOS)
        @State private var name = "Mac"
    #else
        @State private var name = "iPhone / iPad"
    #endif
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 8) {
                    YomuMark().frame(width: 36, height: 36)
                    Text("yomu").font(.system(size: 40, weight: .bold)).tracking(-2)
                }.padding(.bottom, 12)
                Text("ライブラリに接続").font(.title2.bold())
                Text("管理コマンドまたは登録済みの端末で発行した使い切りコードを入力します。")
                    .foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 8) {
                    Text("サーバー").font(.subheadline.weight(.medium))
                    TextField("https://yomu.example.com", text: $host).accessibilityIdentifier("host")
                        .autocorrectionDisabled()
                        #if os(iOS)
                            .keyboardType(.URL).textInputAutocapitalization(.never)
                        #endif
                    Text("登録コード").font(.subheadline.weight(.medium)).padding(.top, 6)
                    TextField("使い切りコード", text: $code).textContentType(.oneTimeCode).privacySensitive()
                        .autocorrectionDisabled().accessibilityIdentifier("code")
                    #if os(iOS)
                        ScanPairingCode(code: $code)
                    #endif
                    Text("端末名").font(.subheadline.weight(.medium)).padding(.top, 6)
                    TextField("端末名", text: $name)
                }.textFieldStyle(.roundedBorder).controlSize(.large)
                if let problem { Text(problem).foregroundStyle(.red) }
                Button {
                    busy = true
                    Task {
                        defer { busy = false }
                        do { try await library.pair(host, code: code, name: name.trimmed) } catch {
                            problem = error.localizedDescription
                        }
                    }
                } label: {
                    HStack {
                        if busy { ProgressView().controlSize(.small) }
                        Text(busy ? "接続中…" : "端末を登録").fontWeight(.semibold)
                    }.frame(maxWidth: .infinity, minHeight: 28)
                }.accessibilityIdentifier("register").keyboardShortcut(.defaultAction).controlSize(.large)
                    .buttonStyle(.borderedProminent)
                    .disabled(busy || name.trimmed.isEmpty || code.trimmed.isEmpty || host.trimmed.isEmpty)
            }.frame(maxWidth: 360, alignment: .leading).padding(28)
        }.scrollBounceBehavior(.basedOnSize).defaultScrollAnchor(.center, for: .alignment)
    }
}

struct YomuMark: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        for points in [[(2, 4), (14, 4), (20, 16), (14, 26)], [(27, 4), (38, 4), (21, 34), (10, 34)]] {
            path.addLines(
                points.map { x, y in CGPoint(x: CGFloat(x) * rect.width / 40, y: CGFloat(y) * rect.height / 40) })
            path.closeSubpath()
        }
        return path
    }
}

struct Workspace: View {
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.scenePhase) private var phase
    @State var reader: Reader
    @FocusState private var active: Bool
    let articleID: String?

    init(library: Library, articleID: String?) {
        _reader = State(initialValue: Reader(library: library))
        self.articleID = articleID
    }

    var body: some View {
        GeometryReader { size in
            let narrow = size.size.width < 680 || type.isAccessibilitySize
            let wide = size.size.width >= 1080 && !type.isAccessibilitySize
            if narrow {
                NavigationStack {
                    Headlines(sidebarButton: true)
                        .navigationDestination(
                            isPresented: Binding(
                                get: { reader.pinned != nil }, set: { if !$0 { reader.pinned = nil } })
                        ) {
                            ArticleView()
                        }
                }
            } else {
                HStack(spacing: 0) {
                    if wide {
                        Sidebar().frame(width: min(260, size.size.width * 0.19))
                        Divider()
                    }
                    Headlines(sidebarButton: !wide).frame(
                        width: min(415, max(295, size.size.width * (wide ? 0.275 : 0.36))))
                    Divider()
                    ArticleView()
                }
            }
        }
        .focusable().focused($active).focusEffectDisabled()
        .onKeyPress(phases: .down) { press in
            guard reader.panel == nil, !reader.searchFocused, press.modifiers.subtracting(.shift).isEmpty,
                press.characters.count == 1, let key = press.characters.first, "jkmsf/?".contains(key)
            else { return .ignored }
            reader.perform(key)
            return .handled
        }
        .onOpenURL { link in Task { await reader.fromURL(link) } }
        .task {
            active = true
            if let articleID { await reader.open(articleID) }
        }
        .onChange(of: phase, initial: true) { _, _ in checkShares() }
        .sheet(item: $reader.panel, onDismiss: checkShares) { panel in
            PanelView(panel: panel)
        }
        .environment(reader)
        #if os(macOS)
            .focusedSceneValue(\.reader, reader)
        #endif
    }

    private func checkShares() {
        #if os(iOS)
            guard phase == .active, reader.panel == nil,
                let file = Library.sharedLinks.first, let link = try? String(contentsOf: file, encoding: .utf8)
            else { return }
            reader.panel = .subscribe(link)
            try? FileManager.default.removeItem(at: file)
        #endif
    }
}

#if os(macOS)
    extension FocusedValues {
        @Entry var reader: Reader?
    }
    public struct ReaderCommands: Commands {
        @FocusedValue(\.reader) private var reader
        public init() {}
        public var body: some Commands {
            CommandMenu("ライブラリ") {
                Button("購読を追加…") { reader?.panel = .subscribe("") }.keyboardShortcut(
                    "n", modifiers: [.command, .shift])
                Button("更新") { Task { await reader?.library.sync() } }.keyboardShortcut("r")
                Button("検索") { reader?.perform("/") }.keyboardShortcut("f")
                Divider()
                Button("次の記事") { reader?.navigate(1) }.keyboardShortcut(.downArrow, modifiers: [.command])
                Button("前の記事") { reader?.navigate(-1) }.keyboardShortcut(.upArrow, modifiers: [.command])
                Button("Wiki") { reader?.panel = .wiki }.keyboardShortcut("w", modifiers: [.command, .shift])
                Button("設定と配信…") { reader?.panel = .preferences }.keyboardShortcut(",")
            }
        }
    }
#endif
