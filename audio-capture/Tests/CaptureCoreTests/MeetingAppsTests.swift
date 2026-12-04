import Testing
@testable import CaptureCore

@Test func zoomIsAMeetingApp() {
    #expect(MeetingApps.match("us.zoom.xos") == MeetingApp(id: "us.zoom.xos", name: "Zoom"))
}

@Test func aBrowserHelperIsNamedForItsBrowser() {
    let chrome = MeetingApp(id: "com.google.Chrome", name: "Google Chrome")
    #expect(MeetingApps.match("com.google.Chrome.helper") == chrome)
    #expect(MeetingApps.match("com.apple.WebKit.GPU") == MeetingApp(id: "com.apple.Safari", name: "Safari"))
    // Arc's helpers are spelled in lower case.
    #expect(MeetingApps.match("company.thebrowser.browser.helper") == MeetingApp(id: "company.thebrowser.Browser", name: "Arc"))
}

@Test func ardiaAndItsHelpersAreArdia() {
    let ardia = MeetingApp(id: "com.ardia.browser", name: "Ardia")
    #expect(MeetingApps.match("com.ardia.browser") == ardia)
    #expect(MeetingApps.match("com.ardia.browser.helper") == ardia)
}

@Test func browsersSharingAVendorPrefixKeepTheirOwnNames() {
    #expect(MeetingApps.match("company.thebrowser.dia") == MeetingApp(id: "company.thebrowser.dia", name: "Dia"))
    #expect(MeetingApps.match("org.mozilla.firefox") == MeetingApp(id: "org.mozilla.firefox", name: "Firefox"))
    #expect(MeetingApps.match("org.mozilla.thunderbird") == nil)
}

@Test func bothTeamsAppsAreTeams() {
    let teams = MeetingApp(id: "com.microsoft.teams", name: "Microsoft Teams")
    #expect(MeetingApps.match("com.microsoft.teams") == teams)
    #expect(MeetingApps.match("com.microsoft.teams2") == teams)
}

@Test func dictationVoiceMemosAndHumlaAreNotMeetings() {
    for id in [
        "com.apple.VoiceMemos",
        "com.apple.SpeechRecognitionCore.speechrecognitiond",
        "com.electron.wispr-flow",
        "com.superduper.superwhisper",
        "com.goodsnooze.MacWhisper",
        "com.prakashjoshipax.VoiceInk",
        "no.humla.app",
    ] {
        #expect(MeetingApps.match(id) == nil, "\(id)")
    }
}
