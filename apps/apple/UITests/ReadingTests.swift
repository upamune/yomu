import XCTest

@MainActor
final class ReadingTests: XCTestCase {
    private func checkAssistantPrompt(_ app: XCUIApplication) {
        app.buttons["ライブラリ"].tap()
        let assistant = app.buttons["AI アシスタント"]
        XCTAssertTrue(assistant.waitForExistence(timeout: 8))
        assistant.tap()
        let prompt = app.buttons["朝のブリーフィングを 08:00 に変更して"]
        XCTAssertTrue(prompt.waitForExistence(timeout: 8))
        prompt.tap()
        XCTAssertTrue(app.buttons["実行する"].waitForExistence(timeout: 12))
        app.buttons["取り消す"].tap()
        XCTAssertTrue(app.staticTexts["取り消しました"].waitForExistence(timeout: 8))
        app.buttons["閉じる"].tap()
    }

    private func checkAISettings(_ app: XCUIApplication) {
        app.buttons["ライブラリ"].tap()
        let settings = app.buttons["設定と配信"]
        XCTAssertTrue(settings.waitForExistence(timeout: 8))
        settings.tap()
        let ai = app.buttons["AI の設定"]
        XCTAssertTrue(ai.waitForExistence(timeout: 8))
        ai.tap()
        let standard = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'デフォルト'")).firstMatch
        XCTAssertTrue(standard.waitForExistence(timeout: 8))
        standard.tap()
        let create = app.buttons["新しいプロファイル"]
        XCTAssertTrue(create.waitForExistence(timeout: 8))
        create.tap()
        let name = app.textFields["名前"]
        XCTAssertTrue(name.waitForExistence(timeout: 8))
        name.tap()
        name.typeText("Quick")
        let provider = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'プロバイダー'")).firstMatch
        XCTAssertTrue(provider.waitForExistence(timeout: 8))
        provider.tap()
        app.buttons["動作確認用"].tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'モデル'")).firstMatch.tap()
        let model = app.buttons["mock-fast"]
        XCTAssertTrue(model.waitForExistence(timeout: 8))
        model.tap()
        app.buttons["作成して選択"].tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Quick'")).firstMatch.waitForExistence(timeout: 8))
        let rss = app.buttons.matching(NSPredicate(format: "label CONTAINS '要約と翻訳の自動生成'")).firstMatch
        if !rss.isHittable { app.swipeUp() }
        XCTAssertTrue(rss.waitForExistence(timeout: 8))
        rss.tap()
        let save = app.buttons["設定を保存"]
        XCTAssertTrue(save.waitForExistence(timeout: 8))
        save.tap()
        XCTAssertTrue(rss.waitForExistence(timeout: 8))
        let later = app.buttons.matching(NSPredicate(format: "label CONTAINS '自動保存と要約'")).firstMatch
        if !later.isHittable { app.swipeUp() }
        later.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 8))
        save.tap()
        XCTAssertTrue(later.waitForExistence(timeout: 8))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(ai.waitForExistence(timeout: 8))
        app.buttons["閉じる"].tap()
    }

    private func checkBriefing(_ app: XCUIApplication) {
        let today = app.buttons["今日"]
        if !today.waitForExistence(timeout: 3) {
            let library = app.buttons["ライブラリ"]
            XCTAssertTrue(library.waitForExistence(timeout: 8))
            library.tap()
        }
        XCTAssertTrue(today.waitForExistence(timeout: 8))
        today.tap()
        XCTAssertTrue(app.navigationBars["朝のブリーフィング"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["朝のテスト概要"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["今日の重要ニュース"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["朝のテスト話題"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["朝のテスト話題の要約"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["冬のフェリー時刻表 を開く"].waitForExistence(timeout: 8))
        let close = app.buttons["閉じる"]
        XCTAssertTrue(close.waitForExistence(timeout: 8))
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 8))
    }

    func testReadAndResume() async throws {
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
        XCTAssertFalse(pin.exists)
        app.buttons["next"].tap()
        XCTAssertTrue(pin.waitForExistence(timeout: 10))
        pin.tap()
        pin.typeText(code.lowercased())
        let groups = NSPredicate(format: "identifier == 'code' AND value MATCHES %@", "[A-F0-9]{4}( [A-F0-9]{4}){3}")
        XCTAssertTrue(app.textFields.matching(groups).firstMatch.waitForExistence(timeout: 3))
        app.buttons["register"].tap()
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'headline.'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        checkBriefing(app)
        checkAssistantPrompt(app)
        checkAISettings(app)
        row.tap()
        let save = app.buttons["あとで読む"]
        XCTAssertTrue(save.waitForExistence(timeout: 12))
        app.buttons["reading.translation"].tap()
        let bilingual = app.buttons["readMode.2"]
        XCTAssertTrue(bilingual.waitForExistence(timeout: 8))
        bilingual.tap()
        let translation = app.textViews.matching(NSPredicate(format: "label CONTAINS '確認訳' OR value CONTAINS '確認訳'")).firstMatch
        XCTAssertTrue(translation.waitForExistence(timeout: 12))
        app.buttons["reading.translation"].tap()
        app.buttons["readMode.1"].tap()
        save.tap()
        XCTAssertTrue(app.buttons["保存を解除"].waitForExistence(timeout: 12))
        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        row.tap()
        XCTAssertTrue(app.buttons["保存を解除"].waitForExistence(timeout: 12))
    }
}
