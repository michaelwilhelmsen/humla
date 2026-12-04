/// An app on the meeting allowlist, named for the app the user knows.
public struct MeetingApp: Equatable, Sendable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// The bundle id and name of the app behind a process, as far as they are known.
public struct AppIdentity: Equatable, Sendable {
    public let id: String?
    public let name: String?

    public init(id: String?, name: String?) {
        self.id = id
        self.name = name
    }
}

/// The apps whose microphone use counts as a meeting. Matched by bundle-id
/// prefix, ignoring case, so a helper process counts as its app.
/// Bundle ids adapted from stenoai's `app/meeting-detect.js` (MIT).
public enum MeetingApps {
    private static let entries: [(prefix: String, app: MeetingApp)] = {
        let zoom = MeetingApp(id: "us.zoom.xos", name: "Zoom")
        let teams = MeetingApp(id: "com.microsoft.teams", name: "Microsoft Teams")
        let webex = MeetingApp(id: "Cisco-Systems.Spark", name: "Webex")
        let faceTime = MeetingApp(id: "com.apple.FaceTime", name: "FaceTime")
        let safari = MeetingApp(id: "com.apple.Safari", name: "Safari")
        let chrome = MeetingApp(id: "com.google.Chrome", name: "Google Chrome")
        let edge = MeetingApp(id: "com.microsoft.edgemac", name: "Microsoft Edge")
        let arc = MeetingApp(id: "company.thebrowser.Browser", name: "Arc")
        let firefox = MeetingApp(id: "org.mozilla.firefox", name: "Firefox")
        return [
            ("us.zoom.xos", zoom),
            ("com.microsoft.teams", teams),
            ("Cisco-Systems.Spark", webex),
            ("com.cisco.webexmeetingsapp", webex),
            ("com.webex.meetingmanager", webex),
            ("com.apple.FaceTime", faceTime),
            // Call audio for FaceTime and Continuity calls runs in this daemon.
            ("com.apple.avconferenced", faceTime),
            ("com.hnc.Discord", MeetingApp(id: "com.hnc.Discord", name: "Discord")),
            ("com.tinyspeck.slackmacgap", MeetingApp(id: "com.tinyspeck.slackmacgap", name: "Slack")),
            ("com.logmein.GoToMeeting", MeetingApp(id: "com.logmein.GoToMeeting", name: "GoToMeeting")),
            ("com.bluejeansnet.BlueJeans", MeetingApp(id: "com.bluejeansnet.BlueJeans", name: "BlueJeans")),
            ("com.google.meetings", MeetingApp(id: "com.google.meetings", name: "Google Meet")),
            ("com.apple.Safari", safari),
            ("com.apple.WebKit", safari),
            ("com.google.Chrome", chrome),
            ("org.chromium.", MeetingApp(id: "org.chromium.Chromium", name: "Chromium")),
            ("com.microsoft.edgemac", edge),
            ("company.thebrowser.dia", MeetingApp(id: "company.thebrowser.dia", name: "Dia")),
            ("company.thebrowser.", arc),
            ("com.brave.Browser", MeetingApp(id: "com.brave.Browser", name: "Brave")),
            ("com.ardia.browser", MeetingApp(id: "com.ardia.browser", name: "Ardia")),
            ("org.mozilla.firefox", firefox),
            ("org.mozilla.nightly", firefox),
            ("org.mozilla.plugincontainer", firefox),
        ]
    }()

    public static func match(_ bundleID: String) -> MeetingApp? {
        let id = bundleID.lowercased()
        return entries.first { id.hasPrefix($0.prefix.lowercased()) }?.app
    }
}
