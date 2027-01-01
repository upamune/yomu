import SwiftUI
#if os(iOS)
import UIKit
private typealias PassageFont = UIFont
private typealias PassageColor = UIColor
#else
import AppKit
private typealias PassageFont = NSFont
private typealias PassageColor = NSColor
#endif

@MainActor
struct SelectablePassage {
    let text: NSAttributedString
    let ask: (String) -> Void
    let mark: (String, Int) -> Void
    let translate: () -> Void
    let seek: (Int) -> Void

    init(_ line: String, index: Int, translated: Bool, secondary: Bool, size: CGFloat, rank: Int?,
         article: Article, highlights: [Highlight]?, reader: Reader, currentCue: Bool) {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = size * (rank == nil ? 0.54 : 0.2)
        let font = PassageFont.systemFont(ofSize: size * (rank.map { ReaderType.headingScale[$0 - 1] } ?? 1),
                                          weight: rank.map { $0 <= 3 ? .bold : .semibold } ?? .regular)
        let body = NSMutableAttributedString(string: line, attributes: [
            .font: font, .paragraphStyle: style, .foregroundColor: PassageColor(secondary ? Ink.dim : Ink.ink)
        ])
        // Style the existing range so selections still address the publisher's text.
        if article.episode?.starts?.indices.contains(index) == true, let range = Episode.speaker(in: line) {
            body.addAttribute(.font, value: PassageFont.systemFont(ofSize: size, weight: .bold), range: range)
            if currentCue { body.addAttribute(.foregroundColor, value: PassageColor(Ink.link), range: range) }
        }
        let revision = article.revision
        for h in highlights ?? [] where h.revision == revision && h.paragraph == index {
            if let range = h.range(in: line, translated: translated) {
                body.addAttribute(.backgroundColor, value: PassageColor(Color.yellow.opacity(0.35)), range: NSRange(range, in: line))
            }
        }
        if !translated, article.episode?.starts == nil {
            for link in article.episode?.noteLinks?[String(index)] ?? [] {
                if let (range, url) = link.target(in: line) {
                    body.addAttribute(.link, value: url, range: range)
                }
            }
        }
        text = body
        let current = { reader.pinned?.id == article.id && reader.pinned?.revision == revision }
        seek = { second in
            if current() { reader.library.audio.play(article, at: second, in: reader.library) }
        }
        ask = { if current() { reader.askHere(index, selection: $0, translated: translated) } }
        mark = { quote, start in
            guard current() else { return }
            reader.panel = .annotation(article, Highlight(id: UUID().uuidString, revision: revision,
                paragraph: index, start: start, quote: quote, note: "", tags: [], translation: translated ? line : nil))
        }
        translate = { if current() { reader.translate("T", at: index) } }
    }

    func excerpt(_ range: NSRange) -> String? {
        Self.excerpt(range, in: text.string)
    }

    nonisolated static func excerpt(_ range: NSRange, in line: String) -> String? {
        guard let bounds = Range(range, in: line) else { return nil }
        let value = String(line[bounds])
        guard value.utf16.count == range.length else { return nil }
        return value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : value
    }
}

#if os(iOS)
extension SelectablePassage: UIViewRepresentable {
    final class Actions: NSObject, UITextViewDelegate {
        var passage: SelectablePassage
        init(_ passage: SelectablePassage) { self.passage = passage }
        func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case let .link(url) = textItem.content, let seconds = EpisodeLink.time(url) else { return defaultAction }
            return UIAction { [weak self] _ in self?.passage.seek(seconds) }
        }
        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange,
                      suggestedActions: [UIMenuElement]) -> UIMenu? {
            let source = passage
            guard let quote = source.excerpt(range) else { return nil }
            let highlight = UIAction(title: "ハイライト") { _ in source.mark(quote, range.location) }
            let ask = UIAction(title: "AIに質問") { _ in source.ask(quote) }
            let translate = UIAction(title: "この段落を翻訳") { _ in source.translate() }
            return UIMenu(children: [highlight, ask] + suggestedActions + [translate])
        }
    }

    func makeCoordinator() -> Actions { Actions(self) }
    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.isScrollEnabled = false
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.backgroundColor = .clear
        view.delegate = context.coordinator
        return view
    }
    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.passage = self
        if !view.attributedText.isEqual(to: text) { view.attributedText = text }
    }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        return uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    }
}
#else
extension SelectablePassage: NSViewRepresentable {
    final class PassageView: NSTextView {
        var passage: SelectablePassage?
        override func clicked(onLink link: Any, at charIndex: Int) {
            if let url = link as? URL, let seconds = EpisodeLink.time(url) {
                passage?.seek(seconds)
            } else { super.clicked(onLink: link, at: charIndex) }
        }
        override func menu(for event: NSEvent) -> NSMenu? {
            let menu = super.menu(for: event) ?? NSMenu()
            guard let source = passage else { return menu }
            var range = selectedRange()
            if range.length == 0 { range = NSRange(location: 0, length: source.text.length) }
            guard let quote = source.excerpt(range) else { return menu }
            menu.insertItem(.separator(), at: 0)
            func add(_ title: String, _ callback: @escaping () -> Void) {
                let item = NSMenuItem(title: title, action: #selector(invoke(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = callback
                menu.insertItem(item, at: 0)
            }
            add("この段落を翻訳", source.translate)
            add("AIに質問") { source.ask(quote) }
            add("ハイライト") { source.mark(quote, range.location) }
            return menu
        }
        @objc private func invoke(_ item: NSMenuItem) {
            (item.representedObject as? () -> Void)?()
        }
    }
    func makeNSView(context: Context) -> PassageView {
        let view = PassageView()
        view.isEditable = false
        view.isSelectable = true
        view.drawsBackground = false
        view.textContainerInset = .zero
        view.textContainer?.lineFragmentPadding = 0
        view.textContainer?.widthTracksTextView = true
        return view
    }
    func updateNSView(_ view: PassageView, context: Context) {
        view.passage = self
        if !view.attributedString().isEqual(to: text) { view.textStorage?.setAttributedString(text) }
    }
    func sizeThatFits(_ proposal: ProposedViewSize, nsView: PassageView, context: Context) -> CGSize? {
        guard let width = proposal.width, let container = nsView.textContainer, let layout = nsView.layoutManager else { return nil }
        container.containerSize = CGSize(width: width, height: .greatestFiniteMagnitude)
        layout.ensureLayout(for: container)
        return CGSize(width: width, height: ceil(layout.usedRect(for: container).height))
    }
}
#endif
