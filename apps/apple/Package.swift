// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ReaderKit",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "ReaderKit", targets: ["ReaderKit"])],
    targets: [
        .target(name: "ReaderKit", resources: [.process("Brand.xcassets")]),
        .testTarget(name: "ReaderKitTests", dependencies: ["ReaderKit"])
    ]
)
