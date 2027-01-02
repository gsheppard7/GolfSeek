import XCTest

/// Plays through the app the way a golfer would and keeps a picture of each step.
final class PlayTests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        app.launchArguments = ["--ui-testing"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Driver · 279 yd"].waitForExistence(timeout: 20), "No tee call on hole 1")
    }

    private func shoot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    private func tap(_ label: String) {
        let button = app.buttons[label].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 5), "Missing button: \(label)")
        button.tap()
    }

    func testPlayAShotAndLogIt() {
        tap("Why, and log your shot")
        XCTAssertTrue(app.staticTexts["Where did it end up?"].waitForExistence(timeout: 3))
        sleep(1)
        shoot("details")
        // The lie picker has a Fairway button too. The log card's is the last one.
        app.scrollViews.firstMatch.swipeUp()
        sleep(1)
        shoot("log")
        let fairways = app.buttons.matching(identifier: "Fairway")
        fairways.element(boundBy: fairways.count - 1).tap()
        XCTAssertTrue(app.staticTexts["Shot 2"].waitForExistence(timeout: 5))
        sleep(1)
        shoot("second-shot")
        tap("Round")
        tap("Shots")
        XCTAssertTrue(app.staticTexts["Driver"].waitForExistence(timeout: 3))
        shoot("shots")
    }

    func testYardageLiesAndMap() {
        tap("Fairway")
        tap("150")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH '150 yd to pin'")).firstMatch.waitForExistence(timeout: 5))
        sleep(1)
        shoot("fairway-150")
        tap("Bunker")
        sleep(1)
        shoot("bunker-150")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.42)).tap()
        sleep(1)
        shoot("map-tap")
    }

    func testReadAPutt() {
        tap("Green")
        XCTAssertTrue(app.staticTexts["Tap the map where your ball is"].waitForExistence(timeout: 3))
        sleep(1)
        shoot("green")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.42, dy: 0.4)).tap()
        XCTAssertTrue(app.buttons["Roll this putt"].waitForExistence(timeout: 3))
        sleep(1)
        shoot("putt")
        tap("Roll this putt")
        sleep(1)
        shoot("putt-rolling")
        tap("Move hole")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.25)).tap()
        sleep(1)
        shoot("moved-hole")
    }

    func testPlanAHole() {
        tap("Plan")
        XCTAssertTrue(app.staticTexts["Plan A"].waitForExistence(timeout: 5))
        sleep(1)
        shoot("plan")
        tap("Next hole")
        sleep(1)
        shoot("plan-2")
        tap("All 18")
        XCTAssertTrue(app.staticTexts["Average round"].waitForExistence(timeout: 20))
        sleep(1)
        shoot("round")
    }

    func testFindMyBall() {
        tap("Why, and log your shot")
        sleep(1)
        app.scrollViews.firstMatch.swipeUp()
        app.scrollViews.firstMatch.swipeUp()
        tap("Can't find it")
        XCTAssertTrue(app.staticTexts["Find my ball"].waitForExistence(timeout: 3))
        sleep(1)
        shoot("find")
        tap("Started right")
        tap("Curved right")
        tap("Add distance")
        tap("Carried at least")
        tap("240 yd")
        sleep(1)
        shoot("find-right")
        tap("Found it")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.3)).tap()
        XCTAssertTrue(app.staticTexts["Shot 2"].waitForExistence(timeout: 5))
    }

    func testTryAnotherClub() {
        tap("Why, and log your shot")
        sleep(1)
        app.scrollViews.firstMatch.swipeUp(velocity: .slow)
        tap("Try 2-iron")
        sleep(1)
        shoot("browse")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.35)).tap()
        sleep(1)
        shoot("own-aim")
        XCTAssertTrue(app.buttons["Back to the caddie's pick"].exists, "Aiming moved the ball")
        tap("Watch this shot in 3D")
        sleep(2)
        shoot("own-aim-3d")
        tap("Close")
        tap("Back to the caddie's pick")
        XCTAssertTrue(app.staticTexts["Driver · 279 yd"].waitForExistence(timeout: 3))
    }

    func testScoreAHole() {
        tap("Why, and log your shot")
        sleep(1)
        app.scrollViews.firstMatch.swipeUp()
        sleep(1)
        let greens = app.buttons.matching(identifier: "Green")
        greens.element(boundBy: greens.count - 1).tap()
        sleep(1)
        shoot("putts-taken")
        tap("Finished with 2 putts")
        XCTAssertTrue(app.staticTexts["Hole 1: 3. Round 3 (-1)"].waitForExistence(timeout: 5))
        sleep(1)
        shoot("next-tee")
        tap("Round")
        sleep(1)
        shoot("scorecard")
        tap("Hole 2 score")
        sleep(1)
        shoot("score-editor")
        tap("Save")
        XCTAssertTrue(app.buttons["New round"].waitForExistence(timeout: 3))
    }

    func testAddAGolfer() {
        tap("Bag")
        tap("Golfer, \(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Golfer, '")).firstMatch.label.dropFirst(8))")
        tap("New golfer")
        app.textFields["Name"].tap()
        app.textFields["Name"].typeText("Test golfer")
        shoot("new-golfer")
        tap("Add")
        XCTAssertTrue(app.buttons["Golfer, Test golfer"].waitForExistence(timeout: 5))
        sleep(1)
        shoot("new-bag")
        tap("Play")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Driver · 2'")).firstMatch.waitForExistence(timeout: 5))
        sleep(1)
        shoot("new-golfer-tee")
    }

    func testWatchAPlannedHole() {
        tap("Plan")
        XCTAssertTrue(app.staticTexts["Plan A"].waitForExistence(timeout: 5))
        sleep(1)
        tap("Watch a typical hole in 3D")
        sleep(4)
        shoot("plan-3d")
        sleep(7)
        shoot("plan-3d-second")
        tap("Close")
    }

    func testReplay() {
        tap("Watch this shot in 3D")
        sleep(3)
        shoot("replay")
        tap("Your view")
        sleep(2)
        shoot("your-view")
        tap("Close")
        XCTAssertTrue(app.buttons["Next hole"].waitForExistence(timeout: 3))
    }

    func testBagAndConditions() {
        tap("Next hole")
        sleep(1)
        shoot("hole-2")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Wind'")).firstMatch.tap()
        XCTAssertTrue(app.sliders.firstMatch.waitForExistence(timeout: 3))
        app.sliders.firstMatch.adjust(toNormalizedSliderPosition: 0.5)
        sleep(1)
        shoot("conditions")
        tap("Done")
        sleep(1)
        shoot("windy")
        tap("Bag")
        sleep(1)
        shoot("bag")
        app.staticTexts["7-iron"].firstMatch.tap()
        sleep(1)
        shoot("club")
    }
}
