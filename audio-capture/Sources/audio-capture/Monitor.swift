import AppKit
import CaptureCore
import CoreAudio
import Foundation

/// `audio-capture monitor [--report-unknown]` (#83): one JSON line each time a
/// meeting app starts or stops using the microphone. The allowlist is matched
/// here, so mic use by any other app never leaves this process. Listing Core
/// Audio's process objects is not capture, so this needs no permission.
func runMonitor(reportUnknown: Bool) -> Never {
    guard #available(macOS 14, *) else {
        printJSON(["event": "unsupported"])
        exit(0)
    }
    let launcher = getppid()
    var tracker = MicUseTracker(reportUnknown: reportUnknown)
    while true {
        if Responsibility.launcherGone(original: launcher) { exit(0) }
        let capturing = MicProcesses.capturingInput()
        let uses = tracker.update(capturing: Set(capturing.keys)) { pid in
            MicProcesses.app(pid: pid, object: capturing[pid])
        }
        for use in uses {
            printJSON(line(for: use))
        }
        Thread.sleep(forTimeInterval: 1)
    }
}

private func line(for use: MicUse) -> [String: Any] {
    switch use {
    case .start(let app, let pid):
        return line("start", app, pid)
    case .stop(let app, let pid):
        return line("stop", app, pid)
    case .unknown(let id, let name):
        var line: [String: Any] = ["event": "unknown", "app_id": id]
        if let name { line["app_name"] = name }
        return line
    }
}

private func line(_ event: String, _ app: MeetingApp, _ pid: Int32) -> [String: Any] {
    ["event": event, "app_id": app.id, "app_name": app.name, "pid": pid, "ts": Date().timeIntervalSince1970]
}

@available(macOS 14, *)
private enum MicProcesses {
    /// Every process capturing the microphone now, with its Core Audio process object.
    static func capturingInput() -> [pid_t: AudioObjectID] {
        let capturing = CoreAudioProcesses.all()
            .filter { CoreAudioProcesses.isRunning($0.object, kAudioProcessPropertyIsRunningInput) }
            .map { ($0.pid, $0.object) }
        return Dictionary(capturing, uniquingKeysWith: { first, _ in first })
    }

    /// The bundle id and name of the app behind a process: the app macOS holds
    /// responsible for it, so a browser's helper reads as the browser. Humla's
    /// own processes resolve to nothing.
    static func app(pid: pid_t, object: AudioObjectID?) -> (id: String?, name: String?) {
        if Responsibility.isHumla(pid) { return (nil, nil) }
        for candidate in [Responsibility.responsible(for: pid) ?? pid, pid] {
            if let app = NSRunningApplication(processIdentifier: candidate), let id = app.bundleIdentifier {
                return (id, app.localizedName)
            }
        }
        // coreaudiod knows the client's bundle id even for a helper that
        // NSRunningApplication can't resolve.
        let path = executablePath(pid)
        let name = path.map { ($0 as NSString).lastPathComponent }
        if let object, let id = bundleID(of: object) { return (id, name) }
        if let path, let id = bundleID(containing: path) { return (id, name) }
        return (nil, name)
    }

    private static func bundleID(of object: AudioObjectID) -> String? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyBundleID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var value: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &value) == noErr,
              let id = value?.takeRetainedValue() as String?, !id.isEmpty else { return nil }
        return id
    }

    private static func executablePath(_ pid: pid_t) -> String? {
        var buffer = [CChar](repeating: 0, count: 4096)
        guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
        return String(cString: buffer)
    }

    /// A helper's executable lives inside its app's bundle.
    private static func bundleID(containing path: String) -> String? {
        guard let range = path.range(of: ".app/") else { return nil }
        return Bundle(path: String(path[..<range.lowerBound]) + ".app")?.bundleIdentifier
    }
}
