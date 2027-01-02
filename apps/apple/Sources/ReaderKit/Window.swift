import SwiftUI
#if os(iOS)
    import GameController
#endif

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
        .tint(Ink.link)
        .alert("yomu", isPresented: Binding(get: { library.notice != nil }, set: { if !$0 { library.notice = nil } }))
        {
            Button("閉じる", role: .cancel) {}
        } message: {
            Text(library.notice ?? "")
        }
        #if os(macOS)
            .task { await library.connectLocalIfRequested() }
        #endif
        .onChange(of: phase) { _, phase in
            if phase != .active { library.audio.save(in: library) }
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
    @State private var step = 0
    @State private var code = ""
    @State private var invalid = false
    private var digits: String? { PairingCode.digits(code) }
    #if os(macOS)
        @State private var name = "Mac"
    #else
        @State private var name = "iPhone / iPad"
    #endif
    @State private var busy = false
    @State private var problem: String?
    private var validName: Bool { !name.trimmed.isEmpty && name.trimmed.utf16.count <= 120 }

    @ViewBuilder private var serverStep: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("サーバー").font(.subheadline.weight(.medium))
            TextField("https://yomu.example.com", text: $host).accessibilityIdentifier("host")
                .autocorrectionDisabled()
                #if os(iOS)
                    .keyboardType(.URL).textInputAutocapitalization(.never)
                #endif
            Text("端末名").font(.subheadline.weight(.medium)).padding(.top, Space.tight)
            TextField("端末名", text: $name)
            if !validName {
                Text("端末名は1〜120文字で入力してください。").font(.footnote).foregroundStyle(Ink.danger)
            }
        }.textFieldStyle(.roundedBorder).controlSize(.large)
    }

    @ViewBuilder private var codeStep: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("登録済みの端末で「端末の管理」を開き、ワンタイムコードを発行してください。")
                .foregroundStyle(.secondary)
            HStack {
                Text("端末名: \(name.trimmed)").font(.subheadline.weight(.medium))
                Spacer()
                Button("変更") { step = 0 }
                    .buttonStyle(.bordered).disabled(busy)
                    .accessibilityIdentifier("change-name")
            }
            #if os(iOS)
                ScanPairingCode(code: Binding(get: { code }, set: {
                    code = $0
                    invalid = false
                }))
                    .buttonStyle(.bordered).padding(.vertical, Space.tight)
            #endif
            Text("ワンタイムコード").font(.subheadline.weight(.medium)).padding(.top, Space.tight)
            #if os(iOS)
                PairingField(code: $code, invalid: $invalid)
                    .frame(height: 44).privacySensitive()
            #else
                TextField("0000 0000 0000 0000", text: $code)
                    .font(.body.monospaced().weight(.medium)).textContentType(.oneTimeCode)
                    .privacySensitive().autocorrectionDisabled().accessibilityIdentifier("code")
                    .accessibilityLabel("ワンタイムコード")
                    .onChange(of: code) { _, value in
                        if let raw = PairingCode.digits(value) { code = PairingCode.grouped(raw) }
                    }
            #endif
            if invalid || digits == nil {
                Text("数字と A〜F の16文字を入力してください。").font(.footnote).foregroundStyle(Ink.danger)
            }
            Text("初めての端末では、サーバーで発行したコードを使います。")
                .font(.footnote).foregroundStyle(.secondary)
        }.textFieldStyle(.roundedBorder).controlSize(.large)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.lg) {
                YomuBrand(large: true)
                Text("ライブラリに接続").font(.title2.bold())
                if step == 0 {
                    serverStep
                    if let problem { Text(problem).foregroundStyle(Ink.danger) }
                    Button {
                        step = 1
                    } label: {
                        Text("次へ").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 28)
                    }.accessibilityIdentifier("next").keyboardShortcut(.defaultAction).controlSize(.large)
                        .buttonStyle(.borderedProminent).foregroundStyle(Ink.onLink)
                        .disabled(!validName || host.trimmed.isEmpty)
                } else {
                    codeStep
                    if let problem { Text(problem).foregroundStyle(Ink.danger) }
                    Button {
                        guard let digits, digits.count == 16, validName else { return }
                        busy = true
                        Task {
                            defer { busy = false }
                            do { try await library.pair(host, code: digits, name: name.trimmed) } catch {
                                problem = error.localizedDescription
                            }
                        }
                    } label: {
                        HStack {
                            if busy { ProgressView().controlSize(.small) }
                            Text(busy ? "接続中…" : "端末を登録").fontWeight(.semibold)
                        }.frame(maxWidth: .infinity, minHeight: 28)
                    }.accessibilityIdentifier("register").keyboardShortcut(.defaultAction).controlSize(.large)
                        .buttonStyle(.borderedProminent).foregroundStyle(Ink.onLink)
                        .disabled(busy || !validName || invalid || digits?.count != 16 || host.trimmed.isEmpty)
                }
            }.frame(maxWidth: 360, alignment: .leading).padding(Space.xl)
        }.background(Ink.paper).scrollBounceBehavior(.basedOnSize).defaultScrollAnchor(.center, for: .alignment)
    }
}

struct Workspace: View {
    #if os(iOS)
        @State private var shortcuts = GCKeyboard.coalesced != nil
    #else
        private let shortcuts = true
    #endif
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.scenePhase) private var phase
    @State var reader: Reader
    @State private var compactReader = false
    @FocusState private var active: Bool
    let articleID: String?

    init(library: Library, articleID: String?) {
        _reader = State(initialValue: Reader(library: library))
        self.articleID = articleID
    }

    private var companion: Panel? {
        if compactReader, case .memos = reader.panel { return nil }
        guard reader.pinned != nil, let panel = reader.panel, panel.besideReader else { return nil }
        return panel
    }

    private var modal: Binding<Panel?> {
        Binding(get: { companion == nil ? reader.panel : nil }, set: {
            if companion == nil { reader.panel = $0 }
        })
    }

    @ViewBuilder private func columns(width: CGFloat, narrow: Bool) -> some View {
        let wide = width >= 1080 && !type.isAccessibilitySize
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
                    Sidebar().frame(width: min(260, width * 0.19))
                    Divider()
                }
                if reader.library.state.articles.isEmpty && reader.library.state.sources.isEmpty {
                    Headlines(sidebarButton: !wide)
                } else {
                    if width >= 680 {
                        Headlines(sidebarButton: !wide).frame(width: min(415, max(295, width * (wide ? 0.275 : 0.36))))
                        Divider()
                    }
                    ArticleView()
                }
            }
        }
    }

    var body: some View {
        GeometryReader { size in
            let width = size.size.width
            let narrow = width < 680 || type.isAccessibilitySize
            let side: CGFloat = companion == nil ? 0 : narrow ? width : min(440, max(320, width * 0.38))
            ZStack(alignment: .trailing) {
                columns(width: narrow ? width : width - side, narrow: narrow)
                    .padding(.trailing, narrow ? 0 : side)
                    .allowsHitTesting(!narrow || companion == nil)
                    .accessibilityHidden(narrow && companion != nil)
                if let panel = companion {
                    PanelView(panel: panel, inline: true)
                        .frame(width: side)
                        .background(.background)
                        .overlay(alignment: .leading) { Divider() }
                }
            }
        }
        .onGeometryChange(for: Bool.self) { $0.size.width < 680 } action: { compactReader = $0 }
        .safeAreaInset(edge: .bottom, spacing: 0) { EpisodeMiniPlayer() }
        .focusable().focused($active).focusEffectDisabled()
        .onKeyPress(phases: .down) { press in
            guard shortcuts, reader.panel == nil, !reader.searchFocused else { return .ignored }
            if press.modifiers == .command && press.key == "k" {
                reader.panel = .palette
                return .handled
            }
            guard press.modifiers.subtracting(.shift).isEmpty, press.characters.count == 1 else { return .ignored }
            return reader.receive(press.characters.uppercased()) ? .handled : .ignored
        }
        .overlay(alignment: .bottom) {
            if shortcuts && reader.jumping {
                Text("G　A すべて　U 未読　S あとで読む　P ピックアップ　F スター")
                    .font(.caption).padding().background(.regularMaterial, in: .rect(cornerRadius: Radius.control))
                    .padding()
            }
        }
        .onOpenURL { link in Task { await reader.fromURL(link) } }
        .task {
            active = true
            if let articleID { await reader.open(articleID) }
        }
        .onChange(of: phase, initial: true) { _, _ in checkShares() }
        .sheet(item: modal, onDismiss: checkShares) { panel in
            if case .memos = panel { PanelView(panel: panel).presentationDetents([.medium,.large]) }
            else { PanelView(panel: panel) }
        }
        .environment(reader)
        #if os(iOS)
            .environment(\.showsShortcuts, shortcuts)
            .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidConnect)) { _ in shortcuts = true }
            .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidDisconnect)) { _ in shortcuts = false }
            .onChange(of: phase, initial: true) { _, phase in
                if phase == .active { shortcuts = GCKeyboard.coalesced != nil }
            }
            .onChange(of: shortcuts) { _, connected in
                guard !connected else { return }
                reader.jumping = false
                switch reader.panel {
                case .keys, .palette: reader.panel = nil
                default: break
                }
            }
        #endif
        #if os(macOS)
            .focusedSceneValue(\.reader, reader)
        #endif
    }

    private func checkShares() {
        #if os(iOS)
            guard phase == .active, reader.panel == nil,
                let file = Library.sharedLinks.first, let link = try? BoundedInput.sharedURL(file)
            else { return }
            reader.panel = .subscribe(link.absoluteString, feed: false)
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
                Button("コマンド…") { reader?.panel = .palette }.keyboardShortcut("k").disabled(
                    reader?.panel != nil || reader?.searchFocused == true)
                Button("検索") { reader?.perform("/") }.keyboardShortcut("f")
                Divider()
                Button("次の記事") { reader?.navigate(1) }.keyboardShortcut(.downArrow, modifiers: [.command])
                Button("前の記事") { reader?.navigate(-1) }.keyboardShortcut(.upArrow, modifiers: [.command])
                Button("設定と配信…") { reader?.panel = .preferences }.keyboardShortcut(",")
            }
        }
    }
#endif
