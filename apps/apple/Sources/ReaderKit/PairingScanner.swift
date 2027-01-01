import Foundation

enum PairingCode {
    static func digits(_ value: String) -> String? {
        let raw = value.precomposedStringWithCompatibilityMapping
            .filter { !$0.isWhitespace && $0 != "-" }.uppercased()
        guard raw.utf8.count <= 16, raw.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
        return raw
    }

    static func grouped(_ digits: String) -> String {
        var result = ""
        for (index, digit) in digits.enumerated() {
            if index > 0 && index.isMultiple(of: 4) { result.append(" ") }
            result.append(digit)
        }
        return result
    }
}

#if os(iOS)
    import SwiftUI
    import VisionKit

    // Apply the edit synchronously, before the keyboard sends its next key.
    // Updating formatted text from SwiftUI onChange can overwrite rapid input.
    struct PairingField: UIViewRepresentable {
        @Binding var code: String
        @Binding var invalid: Bool

        func makeCoordinator() -> Coordinator { Coordinator(self) }

        func makeUIView(context: Context) -> UITextField {
            let field = UITextField()
            field.placeholder = "0000 0000 0000 0000"
            field.borderStyle = .roundedRect
            field.textContentType = .oneTimeCode
            field.keyboardType = .asciiCapable
            field.autocapitalizationType = .allCharacters
            field.autocorrectionType = .no
            field.adjustsFontSizeToFitWidth = true
            field.minimumFontSize = 12
            field.font = .monospacedSystemFont(ofSize: 17, weight: .medium)
            field.accessibilityIdentifier = "code"
            field.accessibilityLabel = "ワンタイムコード"
            field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            field.delegate = context.coordinator
            return field
        }

        func updateUIView(_ field: UITextField, context: Context) {
            let formatted = PairingCode.grouped(code)
            if field.text != formatted { field.text = formatted }
        }

        @MainActor
        final class Coordinator: NSObject, UITextFieldDelegate {
            private let entry: PairingField
            init(_ entry: PairingField) { self.entry = entry }

            func textField(_ field: UITextField, shouldChangeCharactersIn range: NSRange,
                           replacementString replacement: String) -> Bool {
                let current = (field.text ?? "") as NSString
                guard NSMaxRange(range) <= current.length else { return false }
                var edit = range
                if replacement.isEmpty, range.length == 1, range.location > 0, current.substring(with: range) == " " {
                    edit.location -= 1
                    edit.length += 1
                }
                let updated = current.replacingCharacters(in: edit, with: replacement)
                let prefix = current.substring(to: edit.location) + replacement
                guard let digits = PairingCode.digits(updated), let before = PairingCode.digits(prefix) else {
                    entry.invalid = true
                    return false
                }
                let cursor = PairingCode.grouped(before).utf16.count
                field.text = PairingCode.grouped(digits)
                if let caret = field.position(from: field.beginningOfDocument, offset: cursor) {
                    field.selectedTextRange = field.textRange(from: caret, to: caret)
                }
                entry.invalid = false
                entry.code = digits
                return false
            }
        }
    }

    struct ScanPairingCode: View {
        @Binding var code: String
        @State private var showing = false

        var body: some View {
            if DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
                Button("QR コードを読み取る", systemImage: "qrcode.viewfinder") { showing = true }
                    .sheet(isPresented: $showing) {
                        NavigationStack {
                            Scanner { value in
                                if let value { code = value }
                                showing = false
                            }
                            .navigationTitle("QR コードを読み取る")
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar { Button("閉じる") { showing = false } }
                        }
                    }
            }
        }
    }

    private struct Scanner: UIViewControllerRepresentable {
        let result: @MainActor (String?) -> Void

        func makeCoordinator() -> Coordinator { Coordinator(result: result) }

        func makeUIViewController(context: Context) -> DataScannerViewController {
            let camera = DataScannerViewController(
                recognizedDataTypes: [.barcode(symbologies: [.qr])],
                recognizesMultipleItems: false, isHighlightingEnabled: true)
            camera.delegate = context.coordinator
            do { try camera.startScanning() } catch { Task { @MainActor in result(nil) } }
            return camera
        }

        func updateUIViewController(_ uiViewController: DataScannerViewController, context: Context) {}
        static func dismantleUIViewController(_ camera: DataScannerViewController, coordinator: Coordinator) {
            camera.stopScanning()
        }

        @MainActor
        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            private let result: @MainActor (String?) -> Void
            init(result: @escaping @MainActor (String?) -> Void) { self.result = result }

            func dataScanner(
                _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
                allItems: [RecognizedItem]
            ) {
                for item in addedItems {
                    if case .barcode(let barcode) = item, let value = barcode.payloadStringValue,
                        let digits = PairingCode.digits(value), digits.count == 16
                    {
                        result(digits)
                        dataScanner.stopScanning()
                        return
                    }
                }
            }
        }
    }
#endif
