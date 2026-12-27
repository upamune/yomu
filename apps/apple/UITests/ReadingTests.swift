import XCTest

@MainActor
final class ReadingTests: XCTestCase {
    func testReadApproveAndResume() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let origin = env["YOMU_TEST_SERVER"], origin.hasPrefix("http://127.0.0.1:"),
            let code = env["YOMU_TEST_CODE"]
        else { throw XCTSkip("Use UITests/run.mjs to start the local fixture.") }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
        app.launch()
        let host = app.textFields["host"]
        XCTAssertTrue(host.waitForExistence(timeout: 15))
        host.tap()
        host.typeText(origin)
        let pin = app.textFields["code"]
        pin.tap()
        pin.typeText(code)
        app.buttons["register"].tap()
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'headline.'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        row.tap()
        let save = app.buttons["あとで読む"]
        XCTAssertTrue(save.waitForExistence(timeout: 12))
        app.buttons["reading.translation"].tap()
        let bilingual = app.buttons["readMode.2"]
        XCTAssertTrue(bilingual.waitForExistence(timeout: 8))
        bilingual.tap()
        let translation = app.staticTexts.matching(NSPredicate(format: "label CONTAINS '確認訳'")).firstMatch
        XCTAssertTrue(translation.waitForExistence(timeout: 12))
        app.buttons["reading.translation"].tap()
        app.buttons["readMode.1"].tap()
        save.tap()
        XCTAssertTrue(app.buttons["保存を解除"].waitForExistence(timeout: 12))
        app.buttons["Wiki に追加"].tap()
        let review = app.buttons["変更案を確認"]
        XCTAssertTrue(review.waitForExistence(timeout: 12))
        review.tap()
        let accept = app.buttons["承認して反映"]
        XCTAssertTrue(accept.waitForExistence(timeout: 12))
        accept.tap()
        XCTAssertTrue(app.buttons["保存を解除"].waitForExistence(timeout: 12))
        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        row.tap()
        XCTAssertTrue(app.buttons["保存を解除"].waitForExistence(timeout: 12))
    }
}
