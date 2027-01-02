import SwiftUI

#if os(macOS)
    import AppKit
    private typealias NativeColor = NSColor
#else
    import UIKit
    private typealias NativeColor = UIColor
#endif

private func srgb(_ rgb: UInt32) -> NativeColor {
    NativeColor(
        red: CGFloat(rgb >> 16) / 255,
        green: CGFloat((rgb >> 8) & 255) / 255,
        blue: CGFloat(rgb & 255) / 255,
        alpha: 1)
}

func adaptiveColor(_ day: UInt32, _ night: UInt32) -> Color {
    #if os(macOS)
        Color(
            nsColor: NSColor(name: nil) { appearance in
                srgb(appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? night : day)
            })
    #else
        Color(uiColor: UIColor { srgb($0.userInterfaceStyle == .dark ? night : day) })
    #endif
}

struct YomuBrand: View {
    var large = false
    var body: some View {
        let size = large ? ReaderSize.heroMark : ReaderSize.mark
        HStack(spacing: large ? Space.md : Space.sm) {
            Image("YomuMark", bundle: .module).resizable()
                .frame(width: size, height: size)
            Image("YomuWordmark", bundle: .module).resizable().renderingMode(.template)
                .scaledToFit().frame(height: size * 0.75).offset(y: size * 0.06)
                .foregroundStyle(Ink.ink)
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("yomu")
    }
}

var minimumTarget: CGFloat {
    #if os(iOS)
        ReaderSize.touch
    #else
        ReaderSize.desktopControl
    #endif
}

extension EnvironmentValues {
    #if os(macOS)
        @Entry var showsShortcuts = true
    #else
        @Entry var showsShortcuts = false
    #endif
}

struct ReaderIconLabel: View {
    @Environment(\.showsShortcuts) private var shortcuts
    let icon: String
    var key: String? = nil
    var body: some View {
        HStack(spacing: Space.micro) {
            Image(systemName: icon).font(.body.weight(.medium))
            if shortcuts, let key { Text(key).font(.caption2.monospaced()).foregroundStyle(Ink.dim) }
        }
        .frame(minWidth: minimumTarget, minHeight: minimumTarget).contentShape(Rectangle())
    }
}

struct IconButton: View {
    let label: String
    let icon: String
    let action: () -> Void
    let key: String?
    init(_ label: String, _ icon: String, key: String? = nil, action: @escaping () -> Void) {
        self.label = label
        self.key = key
        self.icon = icon
        self.action = action
    }
    var body: some View {
        Button(action: action) {
            ReaderIconLabel(icon: icon, key: key)
        }.buttonStyle(.plain).help(label).accessibilityLabel(label)
    }
}
