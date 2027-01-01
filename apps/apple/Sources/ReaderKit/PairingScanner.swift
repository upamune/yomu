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
