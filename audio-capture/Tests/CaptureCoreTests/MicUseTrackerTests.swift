import Testing
@testable import CaptureCore

private let zoom = MeetingApp(id: "us.zoom.xos", name: "Zoom")

/// Resolves pids from a fixed table, counting how often each is asked.
private final class Apps {
    let table: [Int32: (id: String?, name: String?)]
    var asked: [Int32: Int] = [:]
    init(_ table: [Int32: (id: String?, name: String?)]) { self.table = table }
    func resolve(_ pid: Int32) -> AppIdentity {
        asked[pid, default: 0] += 1
        let (id, name) = table[pid] ?? (nil, nil)
        return AppIdentity(id: id, name: name)
    }
}

@Test func aMeetingAppTakingAndReleasingTheMicStartsAndStops() {
    let apps = Apps([100: ("us.zoom.xos", "zoom.us")])
    var tracker = MicUseTracker(reportUnknown: false)
    #expect(tracker.update(capturing: [], resolve: apps.resolve) == [])
    #expect(tracker.update(capturing: [100], resolve: apps.resolve) == [.start(zoom, pid: 100, already: false)])
    #expect(tracker.update(capturing: [100], resolve: apps.resolve) == [])
    #expect(tracker.update(capturing: [], resolve: apps.resolve) == [.stop(zoom, pid: 100)])
}

@Test func anAppOnTheMicAtTheFirstLookWasOnItAlready() {
    let apps = Apps([100: ("us.zoom.xos", "zoom.us"), 101: ("us.zoom.xos", "zoom.us")])
    var tracker = MicUseTracker(reportUnknown: false)
    #expect(tracker.update(capturing: [100], resolve: apps.resolve) == [.start(zoom, pid: 100, already: true)])
    #expect(tracker.update(capturing: [100, 101], resolve: apps.resolve) == [.start(zoom, pid: 101, already: false)])
}

@Test func otherAppsUsingTheMicReportNothing() {
    let apps = Apps([7: ("com.apple.VoiceMemos", "Voice Memos"), 8: (nil, nil)])
    var tracker = MicUseTracker(reportUnknown: false)
    for _ in 0..<3 {
        #expect(tracker.update(capturing: [7, 8], resolve: apps.resolve) == [])
    }
    #expect(tracker.update(capturing: [], resolve: apps.resolve) == [])
    #expect(apps.asked == [7: 1, 8: 1])
}

@Test func humlasOwnProcessesAreNeverReported() {
    let apps = Apps([5: ("no.humla.app", "Humla"), 6: ("no.humla.app.audio-capture", "audio-capture")])
    var tracker = MicUseTracker(reportUnknown: true)
    #expect(tracker.update(capturing: [5, 6], resolve: apps.resolve) == [])
}

@Test func anUnknownAppIsReportedOnceWithoutItsProcess() {
    let apps = Apps([7: ("com.apple.VoiceMemos", "Voice Memos"), 9: ("com.apple.VoiceMemos", "Voice Memos"), 8: (nil, "helper")])
    var tracker = MicUseTracker(reportUnknown: true)
    #expect(tracker.update(capturing: [7, 8], resolve: apps.resolve) == [.unknown(id: "com.apple.VoiceMemos", name: "Voice Memos")])
    #expect(tracker.update(capturing: [], resolve: apps.resolve) == [])
    // The same app again, under a new process, is not reported again.
    #expect(tracker.update(capturing: [9], resolve: apps.resolve) == [])
}
