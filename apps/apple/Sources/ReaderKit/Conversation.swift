import SwiftUI

struct WebSearchToggle: View {
    @Binding var enabled: Bool

    var body: some View {
        Button { enabled.toggle() } label: {
            HStack(alignment: .center, spacing: Space.xs) {
                Image(systemName: "globe")
                Text("Web")
            }.font(.callout.weight(.medium)).fixedSize()
                .foregroundStyle(enabled ? Ink.link : Ink.soft)
                .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
                .background(enabled ? Ink.focus : Color.clear, in: Capsule())
                .frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityLabel("Web 検索")
            .accessibilityValue(enabled ? "オン" : "オフ")
            .help("必要に応じて Web を検索し、指定した URL を読み取ります")
    }
}

struct Conversation: View {
    @AppStorage("webSearch") private var webSearch = true
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    @State private var selected: Set<String>
    @State private var carried: Set<String> = []
    private var sending: Bool { reader.sendingQuestion != nil }
    @State private var excerpt: String
    let scope: Discussion

    init(scope: Discussion) {
        self.scope = scope
        _selected = State(initialValue: Set(scope.ids))
        _excerpt = State(initialValue: scope.selection ?? "")
    }

    private var thread: String? { scope.agent ? reader.agentThread : reader.thread }
    private var draft: String { scope.agent ? reader.agentDraft : reader.question }
    private var prompts: [String] {
        if scope.selection != nil { return ["ここはどういう意味？", "具体例を挙げて説明して", "やさしく言い換えて"] }
        return scope.agent ? ["未読の記事を探して", "いまの設定を教えて", "朝のブリーフィングを 08:00 に変更して"]
            : ["要点を3つにまとめて", "具体例を挙げて説明して", "どんな根拠がある？"]
    }
    private var messages: [Message] {
        library.state.messages.filter { $0.thread == thread && ($0.agent != nil) == scope.agent }
            .sorted { $0.at < $1.at }
    }
    private var threads: [Message] {
        var seen = Set<String>()
        return library.state.messages.filter { ($0.agent != nil) == scope.agent && $0.role == "user" && seen.insert($0.thread).inserted }.reversed()
    }
    private var usage: String { scope.revision == nil ? "library" : "article" }
    private var providers: [String] { library.state.settings.generalProviders }
    private var historyOnly: Bool { !scope.agent && scope.ids.isEmpty && scope.issueId == nil }

    private var destination: String { library.preferred(usage) }
    private var waiting: Bool { messages.last?.pending == true }

    var body: some View {
        @Bindable var reader = reader
        let input = scope.agent ? $reader.agentDraft : $reader.question
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "sparkles").foregroundStyle(Ink.link)
                Picker("会話", selection: scope.agent ? $reader.agentThread : $reader.thread) {
                    Text("新しい会話").tag(nil as String?)
                    ForEach(threads) { Text(String($0.text.prefix(32))).tag(Optional($0.thread)) }
                }.labelsHidden().pickerStyle(.menu).lineLimit(1).onChange(of: thread) { carried.removeAll() }
                Spacer()
                if !historyOnly {
                    Button { reader.panel = .research } label: {
                        Label("ライブラリ全体から探す", systemImage: "magnifyingglass")
                    }.labelStyle(.iconOnly)
                }
            }.padding(.horizontal).frame(minHeight: minimumTarget)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Space.lg) {
                        if !historyOnly && !scope.agent { sources }
                        if messages.isEmpty && !historyOnly && !sending {
                            if scope.agent {
                                Text("ライブラリを整理する").font(.title2.bold())
                                Text("記事を探したり、URL を登録したり、設定を変えられます。変更前に内容を確認できます。")
                                    .foregroundStyle(.secondary)
                            }
                            ForEach(prompts, id: \.self) { prompt in
                                Button { send(prompt) } label: {
                                    HStack { Text(prompt); Spacer(); Image(systemName: "arrow.up").foregroundStyle(.secondary) }
                                        .padding(Space.md).background(Ink.list, in: RoundedRectangle(cornerRadius: 12)).contentShape(Rectangle())
                                }.buttonStyle(.plain).disabled(!canSend(prompt)).accessibilityHint("AI に送信")
                            }
                        }
                        ForEach(messages) { item in
                            message(item).id(item.id)
                        }
                        if let pending = reader.sendingQuestion, pending.discussion == scope.id {
                            questionBubble(pending.text)
                            ProgressView("回答を作成中")
                        }
                    }.padding()
                }.onChange(of: messages.last?.id, initial: true) {
                    if let id = messages.last?.id { proxy.scrollTo(id, anchor: .top) }
                }
            }
            if historyOnly {
                Text("記事・朝のブリーフィングから質問を開くと、この会話を続けられます。").foregroundStyle(.secondary).padding()
            } else {
                if !providers.contains(destination) { Text("AI の設定でプロファイルを確認してください").foregroundStyle(.secondary) }
                HStack(alignment: .center, spacing: Space.sm) {
                    WebSearchToggle(enabled: $webSearch).disabled(waiting)
                    TextField(scope.agent ? "依頼や URL を入力" : "質問する", text: input, axis: .vertical)
                        .textFieldStyle(.plain).lineLimit(1...5).padding(.vertical, Space.sm)
                    Button("送信", systemImage: "arrow.up.circle.fill") { send() }
                        .buttonStyle(.plain).labelStyle(.iconOnly).font(.title).disabled(!canSend(draft))
                }.padding(Space.sm)
                    .background(Ink.list, in: RoundedRectangle(cornerRadius: 20))
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.line))
                    .padding(Space.md)
            }
        }.disabled(sending)
            .task(id: waiting) {
                while waiting && !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(4)) } catch { return }
                    await library.sync()
                }
            }
    }

    private func questionBubble(_ text: String) -> some View {
        Text(text).textSelection(.enabled).padding(Space.md)
            .background(Ink.hover, in: RoundedRectangle(cornerRadius: 16))
            .padding(.leading, Space.xl).frame(maxWidth: .infinity, alignment: .trailing)
    }

    @ViewBuilder private func message(_ item: Message) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            if item.role == "user" {
                questionBubble(item.text)
            } else if let agent = item.agent, item.web == nil, item.pending != true {
                AgentReply(item: item, turn: agent)
            } else if item.pending == true {
                ProgressView(item.text.hasSuffix("中") ? item.text : "回答を作成中")
            } else {
                Text(item.text).textSelection(.enabled).lineSpacing(5)
                if scope.revision != nil, let article = reader.current, scope.ids.contains(article.id), !item.text.trimmed.isEmpty {
                    Button("メモに追加", systemImage: "square.and.pencil") {
                        guard item.text.utf16.count <= 4000 else { library.notice = "メモは4,000文字までです"; return }
                        library.update(article,"memo",.memo(Memo(text: item.text.trimmed,kind: .ai)))
                        reader.panel = .memos
                    }.font(.subheadline)
                }
                if let research = item.web { WebSources(research: research) }
                if !item.citations.isEmpty {
                    DisclosureGroup("出典 \(item.citations.count) 件") { Citations(items: item.citations) }
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if !scope.agent && !historyOnly && item.provider != destination {
                Toggle("この発言を引き継ぐ", isOn: include(item.id, in: $carried))
                    .disabled(!carried.contains(item.id) && carried.count >= 8)
            }
        }
    }

    private func canSend(_ text: String) -> Bool {
        guard !waiting && !sending else { return false }
        let question = text.trimmed
        if scope.agent { return !question.isEmpty && question.utf16.count <= 3000 && providers.contains(destination) }
        return !question.isEmpty && question.utf16.count <= 6000 && providers.contains(destination)
            && (!selected.isEmpty || scope.issueId != nil)
            && (scope.selection == nil
                || (!excerpt.isEmpty && excerpt.utf16.count <= 8000 && scope.selection?.contains(excerpt) == true))
    }

    @ViewBuilder private var sources: some View {
        Group {
            if scope.ids.count > 1 {
                DisclosureGroup("送信する記事（\(selected.count) 件）") {
                    ForEach(scope.ids, id: \.self) { id in
                        if let article = library.state.articles.first(where: { $0.id == id }) {
                            Toggle(article.title, isOn: include(id, in: $selected))
                        }
                    }
                }
            }
            if let selection = scope.selection {
                Text(scope.translated == true ? "訳文から引用" : "引用する範囲").font(.caption)
                TextField("本文の一部", text: $excerpt, axis: .vertical).lineLimit(1...8)
                if !selection.contains(excerpt) || excerpt.isEmpty || excerpt.utf16.count > 8000 {
                    Text("本文と一致する連続した範囲を 8,000 字以内で指定してください。").foregroundStyle(Ink.danger)
                }
            }
        }
    }

    private func include(_ id: String, in values: Binding<Set<String>>) -> Binding<Bool> {
        Binding(
            get: { values.wrappedValue.contains(id) },
            set: { value in
                if value { values.wrappedValue.insert(id) } else { values.wrappedValue.remove(id) }
            })
    }

    private func send(_ suggestion: String? = nil) {
        let text = suggestion ?? draft
        guard canSend(text) else { return }
        reader.sendChat(text, in: scope, web: webSearch, fromDraft: suggestion == nil,
            ids: scope.ids.filter { selected.contains($0) }, excerpt: scope.selection == nil ? nil : excerpt,
            history: carried.isEmpty ? nil : Array(carried)) {
            carried.removeAll()
        }
    }
}

extension Reader {
    func sendChat(_ text: String, in scope: Discussion, web: Bool, fromDraft: Bool,
                  ids: [String], excerpt: String? = nil, history: [String]? = nil,
                  onSent: @escaping @MainActor () -> Void = {}) {
        let usage = scope.revision == nil ? "library" : "article"
        let provider = library.preferred(usage)
        let prior = scope.agent ? agentThread : thread
        let prompt = text.trimmed
        guard sendingQuestion == nil, library.state.settings.generalProviders.contains(provider),
              !prompt.isEmpty, prompt.utf16.count <= (scope.agent ? 3000 : 6000) else { return }
        sendingQuestion = (scope.id, prompt)
        Task {
            defer { sendingQuestion = nil }
            do {
                let reply: Message
                if scope.agent {
                    struct Request: Encodable, Sendable {
                        let provider, question: String
                        let thread: String?
                        let web: Bool
                    }
                    reply = try await library.api.post("agent", Request(provider: provider, question: prompt, thread: prior, web: web))
                } else {
                    let body = Question(usage: usage, web: web, provider: provider, question: prompt, thread: prior,
                        articleIds: ids, selection: excerpt, revision: scope.revision, issueId: scope.issueId,
                        history: history, paragraph: scope.paragraph, translated: scope.translated)
                    reply = try await library.api.post("chat", body)
                }
                if case .chat(let active) = panel, active.id == scope.id {
                    if scope.agent {
                        agentThread = reply.thread
                        if fromDraft && agentDraft == text { agentDraft = "" }
                    } else {
                        thread = reply.thread
                        if fromDraft && question == text { question = "" }
                    }
                    onSent()
                }
            } catch {
                library.notice = error.localizedDescription
            }
            await library.sync()
        }
    }
}

struct WebSources: View {
    @Environment(Library.self) private var library
    @State private var expanded = false
    let research: WebResearch

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Label(research.query.map { "Web 検索 · " + $0 } ?? "参照ページ", systemImage: "globe")
                .font(.caption).foregroundStyle(.secondary)
            if research.sources.isEmpty {
                Text("引用なし").font(.caption).foregroundStyle(.secondary)
            }
            ForEach(research.sources.prefix(expanded ? research.sources.count : 1), id: \.url) { source in
                if let url = source.url.link {
                    HStack(spacing: Space.sm) {
                        Link(destination: url) {
                            HStack {
                                VStack(alignment: .leading, spacing: Space.xs) {
                                    Text(source.title).font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
                                    Text(url.host ?? "").font(.caption).foregroundStyle(.secondary)
                                }.frame(maxWidth: .infinity, alignment: .leading)
                                Image(systemName: "arrow.up.right").font(.caption)
                            }.frame(minHeight: minimumTarget).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        let added = library.hasSaved(source.url)
                        AsyncButton(added ? "保存済み" : "あとで読むに追加", icon: added ? "bookmark.fill" : "bookmark") {
                            let _: Article = try await library.api.post("later", ["url": source.url])
                            await library.sync()
                        }.labelStyle(.iconOnly).buttonStyle(.plain).frame(minWidth: minimumTarget, minHeight: minimumTarget)
                            .disabled(added)
                    }
                }
            }
            if research.sources.count > 1 {
                Button(expanded ? "出典を閉じる" : "ほかの出典（\(research.sources.count - 1) 件）") {
                    expanded.toggle()
                }.font(.subheadline).frame(minHeight: minimumTarget)
            }
        }.padding(Space.md).background(Ink.list, in: RoundedRectangle(cornerRadius: 14))
    }
}

private struct AgentReply: View {
    @Environment(Library.self) private var library
    let item: Message
    let turn: AgentTurn
    @State private var expanded = false
    @State private var busy = false

    private func decide(_ accept: Bool) async throws {
        struct Decision: Encodable, Sendable { let id: String; let accept: Bool }
        busy = true
        defer { busy = false }
        try await library.send("agent/decision", Decision(id: item.id, accept: accept))
    }
    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text(item.text).fontWeight(turn.details.isEmpty ? .regular : .semibold).textSelection(.enabled)
            if turn.state == "answer", let ids = turn.items, !ids.isEmpty {
                ForEach(ids.indices.prefix(expanded ? ids.count : 3), id: \.self) { index in
                    Divider()
                    if let article = library.article(ids[index]) {
                        SearchResult(article: article)
                    } else {
                        if turn.details.indices.contains(index) { Text(turn.details[index]) }
                        Text("この記事は利用できません").font(.caption).foregroundStyle(.secondary)
                    }
                }
                if ids.count > 3 {
                    Button(expanded ? "折りたたむ" : "残り \(ids.count - 3) 件を表示") { expanded.toggle() }
                        .frame(maxWidth: .infinity, minHeight: minimumTarget)
                }
            } else {
                ForEach(turn.details.indices, id: \.self) { index in
                    Text(turn.details[index]).font(.subheadline).foregroundStyle(.secondary).textSelection(.enabled)
                }
            }
            if turn.state == "review", let expiry = turn.expires, Double(expiry) > Date().timeIntervalSince1970 * 1000 {
                Divider()
                HStack {
                    Spacer()
                    AsyncButton("取り消す") { try await decide(false) }.buttonStyle(.borderless)
                    AsyncButton("実行する") { try await decide(true) }.buttonStyle(.borderedProminent)
                }.disabled(busy)
            } else if let status = ["review": "確認期限が過ぎました", "running": "登録中", "applied": "実行済み",
                                    "declined": "取り消しました", "failed": "実行できませんでした"][turn.state] {
                Text(status).font(.caption).foregroundStyle(.secondary)
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(turn.details.isEmpty ? 0 : Space.lg)
            .background(turn.details.isEmpty ? .clear : Ink.list, in: RoundedRectangle(cornerRadius: Radius.row))
    }
}

struct Citations: View {
    @Environment(Reader.self) var reader
    @Environment(Library.self) var library
    let items: [Citation]
    var body: some View {
        ForEach(Array(items.enumerated()), id: \.offset) { offset, citation in
            let article = library.article(citation.articleId)
            Button {
                Task { await reader.open(citation.articleId, revision: citation.revision, at: citation.paragraph) }
            } label: {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("\(article?.title ?? "出典") ・ 段落 \(citation.paragraph + 1)").font(.subheadline.weight(.medium))
                    Text(citation.quote)
                        .lineLimit(3).font(.caption).foregroundStyle(.secondary)
                }.multilineTextAlignment(.leading).frame(minHeight: minimumTarget)
            }.buttonStyle(.plain)
        }
    }
}

private struct Thumbnail: View {
    let article: Article
    var body: some View {
        if article.image != nil {
            Media("article", id: article.id, key: article.image, maximum: 160) { image in
                if let image { image.resizable().scaledToFill() }
            }
            .frame(width: 56, height: 56).background(.quaternary).clipShape(RoundedRectangle(cornerRadius: Radius.control))
        }
    }
}

private struct SearchResult: View {
    @Environment(Reader.self) private var reader
    @Environment(Library.self) private var library
    let article: Article
    var body: some View {
        HStack {
            Button {
                reader.select(article, exact: true)
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Text(article.title).font(.headline).lineLimit(3)
                        Text("\(article.source) · \(article.date.formatted(date: .numeric, time: .omitted))")
                            .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Thumbnail(article: article)
                }.frame(minHeight: minimumTarget).multilineTextAlignment(.leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            Button {
                library.update(article, "saved", .flag(!article.saved))
            } label: {
                Label(article.saved ? "保存を解除" : "あとで読む", systemImage: article.saved ? "bookmark.fill" : "bookmark")
                    .labelStyle(.iconOnly).frame(minWidth: minimumTarget, minHeight: minimumTarget)
            }.buttonStyle(.borderless)
        }
    }
}

struct BriefingView: View {
    @Environment(Reader.self) private var reader
    @Environment(Library.self) private var library
    @State private var selected: String?

    private var issues: [Issue] { library.state.issues.sorted { $0.at > $1.at } }
    private var current: Issue? {
        if let selected, let match = issues.first(where: { $0.id == selected }) { return match }
        return issues.first
    }
    private var paused: Bool {
        let settings = library.state.settings
        return settings.times.isEmpty || settings.weekdays.isEmpty
    }

    var body: some View {
        Group {
            if let issue = current {
                day(issue)
            } else {
                empty
            }
        }.navigationTitle("朝のブリーフィング")
    }

    private var empty: some View {
        ContentUnavailableView {
            Label(paused ? "朝のブリーフィングは休止中です" : "朝のブリーフィングはまだありません", systemImage: "sunrise")
        } description: {
            Text(
                paused
                    ? "「設定と配信」の「ブリーフィングと外部配信」で時刻と曜日を設定すると、再開します。"
                    : "新着の記事が届くと、設定した時刻に朝のブリーフィングが届きます。")
        } actions: {
            Button("設定を開く") { reader.panel = .preferences }.buttonStyle(.borderedProminent)
        }
    }

    private func day(_ issue: Issue) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.lg) {
                if paused { stoppedBanner }
                switcher(issue)
                masthead(issue)
                if !issue.generated { generatedNotice }
                ForEach(Array(issue.topics.enumerated()), id: \.offset) { _, topic in
                    TopicCard(topic: topic, items: issue.items)
                }
                if issue.topics.isEmpty {
                    ForEach(issue.items, id: \.articleId) { item in
                        SourceLinkRow(item: item, representative: true, showsSave: true)
                    }
                }
                olderStories(issue)
                Button {
                    reader.panel = .chat(Discussion(title: "朝のブリーフィング", issueId: issue.id))
                } label: {
                    Label("このブリーフィングに質問", systemImage: "sparkles")
                        .frame(maxWidth: .infinity, minHeight: minimumTarget)
                }.buttonStyle(.bordered)
            }.padding(Space.lg).frame(maxWidth: .infinity, alignment: .leading)
        }.background(Ink.list)
    }

    private var stoppedBanner: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: "pause.circle").foregroundStyle(Ink.gold).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("朝のブリーフィングは休止中です").font(.subheadline.weight(.semibold))
                Text("時刻を空にするか、曜日をすべて外すと配信を止められます。").font(.caption).foregroundStyle(Ink.soft)
                Button("設定を開く") { reader.panel = .preferences }.buttonStyle(.bordered)
            }.frame(maxWidth: .infinity, alignment: .leading)
        }.padding(Space.md).background(Ink.paper, in: RoundedRectangle(cornerRadius: Radius.control))
            .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.line))
    }

    private func switcher(_ issue: Issue) -> some View {
        let index = issues.firstIndex { $0.id == issue.id } ?? 0
        return HStack(spacing: Space.sm) {
            IconButton("前の日", "chevron.left") { move(index, by: 1) }.disabled(index + 1 >= issues.count)
            Menu {
                ForEach(issues) { item in
                    Button {
                        selected = item.id
                    } label: {
                        if item.id == issue.id {
                            Label(dateText(item.at), systemImage: "checkmark")
                        } else {
                            Text(dateText(item.at))
                        }
                    }
                }
            } label: {
                Label(dateText(issue.at), systemImage: "calendar")
                    .font(.subheadline.weight(.medium)).lineLimit(1).minimumScaleFactor(0.75)
                    .frame(maxWidth: .infinity, minHeight: minimumTarget)
                    .padding(.horizontal, Space.sm)
                    .background(Ink.paper, in: RoundedRectangle(cornerRadius: Radius.control))
                    .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.line))
            }.buttonStyle(.plain).accessibilityLabel("日付を選ぶ")
            IconButton("次の日", "chevron.right") { move(index, by: -1) }.disabled(index == 0)
        }
    }

    private func move(_ index: Int, by offset: Int) {
        let next = index + offset
        guard issues.indices.contains(next) else { return }
        selected = issues[next].id
    }

    private func masthead(_ issue: Issue) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("朝のブリーフィング").font(.caption.weight(.semibold)).foregroundStyle(Ink.link)
            Text(dateText(issue.at)).font(.title2.bold()).fixedSize(horizontal: false, vertical: true)
            Text("\(issue.items.count.formatted())件から\(issue.topics.count.formatted())つの話題")
                .font(.caption.monospacedDigit()).foregroundStyle(Ink.dim)
            if !issue.summary.isEmpty {
                Text(issue.summary).font(.body).foregroundStyle(Ink.soft).lineSpacing(5)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    .padding(.top, Space.xs)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var generatedNotice: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            Image(systemName: "exclamationmark.triangle").foregroundStyle(Ink.gold).accessibilityHidden(true)
            Text("AI による要約は作成できませんでした。見出しと元の記事から内容を確認してください。")
                .font(.subheadline).foregroundStyle(Ink.soft).fixedSize(horizontal: false, vertical: true)
        }.padding(Space.md).frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.paper, in: RoundedRectangle(cornerRadius: Radius.control))
            .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.line))
    }

    private func olderStories(_ issue: Issue) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: Space.sm) {
                ForEach(issue.items, id: \.articleId) { item in
                    SourceLinkRow(item: item, representative: false, showsSave: true)
                }
            }.padding(.top, Space.sm)
        } label: {
            Text("この日の記事（\(issue.items.count) 件）").font(.subheadline.weight(.semibold))
                .frame(minHeight: minimumTarget, alignment: .leading)
        }
    }

    private func dateText(_ at: Int64) -> String {
        let date = Date(timeIntervalSince1970: Double(at) / 1000)
        return date.formatted(
            Date.FormatStyle(date: .long, time: .omitted).weekday(.wide).locale(Locale(identifier: "ja_JP")))
    }
}

private struct TopicCard: View {
    let topic: Issue.Topic
    let items: [Issue.Item]

    private var symbol: String {
        switch topic.kind {
        case "lead": "exclamationmark.circle.fill"
        case "interest": "heart.fill"
        case "update": "arrow.triangle.2.circlepath"
        case "discover": "sparkles"
        default: "circle.fill"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(spacing: Space.xs) {
                Image(systemName: symbol).font(.caption).accessibilityHidden(true)
                Text(topic.label).font(.caption.weight(.semibold))
            }.foregroundStyle(Ink.link)
            Text(topic.title).font(.title3.bold()).lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            if !topic.summary.isEmpty {
                Text(topic.summary).font(.subheadline).foregroundStyle(Ink.soft).lineSpacing(4)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            VStack(alignment: .leading, spacing: Space.sm) {
                ForEach(Array(topic.articleIds.enumerated()), id: \.offset) { index, id in
                    if let item = items.first(where: { $0.articleId == id }) {
                        SourceLinkRow(item: item, representative: index == 0, showsSave: index == 0)
                    } else {
                        Text("この記事は利用できません").font(.caption).foregroundStyle(Ink.dim)
                    }
                }
            }
        }.padding(Space.lg).frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.paper, in: RoundedRectangle(cornerRadius: Radius.row))
            .overlay(RoundedRectangle(cornerRadius: Radius.row).stroke(Ink.line))
    }
}

private struct SourceLinkRow: View {
    @Environment(Reader.self) private var reader
    @Environment(Library.self) private var library
    let item: Issue.Item
    let representative: Bool
    let showsSave: Bool

    var body: some View {
        HStack(alignment: .center, spacing: Space.sm) {
            Button {
                Task { await reader.open(item.articleId, revision: item.revision) }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    Image(systemName: "doc.text").font(.caption).foregroundStyle(Ink.dim).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Space.micro) {
                        Text(item.title).font(.subheadline.weight(representative ? .semibold : .regular))
                            .foregroundStyle(Ink.ink).multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        if let article = library.article(item.articleId) {
                            Text(article.source).font(.caption).foregroundStyle(Ink.dim).lineLimit(1)
                        }
                    }
                    Spacer(minLength: Space.xs)
                    Image(systemName: "arrow.up.right").font(.caption.weight(.semibold)).foregroundStyle(Ink.dim)
                        .accessibilityHidden(true)
                }.padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    .frame(maxWidth: .infinity, minHeight: minimumTarget, alignment: .leading)
                    .background(Ink.list, in: RoundedRectangle(cornerRadius: Radius.control))
                    .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.line))
                    .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("\(item.title) を開く")
                .accessibilityHint("記事を開きます")
            if showsSave, let article = library.article(item.articleId) {
                Button {
                    library.update(article, "saved", .flag(!article.saved))
                } label: {
                    Image(systemName: article.saved ? "bookmark.fill" : "bookmark")
                        .foregroundStyle(article.saved ? Ink.link : Ink.dim)
                        .frame(width: minimumTarget, height: minimumTarget)
                        .background(article.saved ? Ink.focus : Ink.list, in: RoundedRectangle(cornerRadius: Radius.control))
                        .overlay(RoundedRectangle(cornerRadius: Radius.control).stroke(Ink.line))
                }.buttonStyle(.plain)
                    .accessibilityLabel(article.saved ? "保存を解除" : "あとで読む")
                    .accessibilityValue(article.saved ? "保存済み" : "未保存")
                    .help(article.saved ? "保存を解除" : "あとで読む")
            }
        }
    }
}
