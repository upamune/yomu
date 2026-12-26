import ReaderKit
import SwiftUI

@main
struct YomuApp: App {
    var body: some Scene {
        WindowGroup("yomu", for: String.self) { article in
            ReaderWindow(articleID: article.wrappedValue)
                #if os(macOS)
                    .frame(minWidth: 420, minHeight: 480)
                #endif
        }
        #if os(macOS)
            .defaultSize(width: 1300, height: 850)
            .commands { ReaderCommands() }
        #endif
    }
}
