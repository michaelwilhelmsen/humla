import Testing
@testable import CaptureCore

private let home = "/Users/me"

@Test func aProcessReadsAsTheOutermostAppAroundIt() {
    #expect(AppBundle.path(containing: "/Applications/zoom.us.app/Contents/MacOS/zoom.us", home: home) == "/Applications/zoom.us.app")
    let helper = "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper"
    #expect(AppBundle.path(containing: helper, home: home) == "/Applications/Google Chrome.app")
    #expect(AppBundle.path(containing: "/Users/me/Applications/Slack.app/Contents/MacOS/Slack", home: home) == "/Users/me/Applications/Slack.app")
    let translocated = "/private/var/folders/ab/cd/T/AppTranslocation/1234/d/Webex.app/Contents/MacOS/Webex"
    #expect(AppBundle.path(containing: translocated, home: home) == "/private/var/folders/ab/cd/T/AppTranslocation/1234/d/Webex.app")
}

@Test func anAppWhereReadingItWouldRaiseAPrivacyPromptIsLeftUnread() {
    for path in [
        "/Users/me/Documents/dev/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
        "/Users/me/Downloads/Zoom.app/Contents/MacOS/zoom.us",
        "/Users/me/Desktop/Call.app/Contents/MacOS/Call",
        "/Users/me/Library/Containers/x/Data/Call.app/Contents/MacOS/Call",
        "/Users/me/ApplicationsOld/Call.app/Contents/MacOS/Call",
        "/Volumes/USB/Zoom.app/Contents/MacOS/zoom.us",
    ] {
        #expect(AppBundle.path(containing: path, home: home) == nil, "\(path)")
    }
}

@Test func aProcessOutsideAnyAppHasNoBundle() {
    #expect(AppBundle.path(containing: "/usr/libexec/avconferenced", home: home) == nil)
}
