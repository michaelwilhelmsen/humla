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
    let watcher = MicWatcher(reportUnknown: reportUnknown)
    let launcherExit = DispatchSource.makeProcessSource(identifier: launcher, eventMask: .exit, queue: watcher.queue)
    launcherExit.setEventHandler { exit(0) }
    launcherExit.resume()
    // A launcher gone before the source was armed never fires it.
    if Responsibility.launcherGone(original: launcher) { exit(0) }
    watcher.start()
    withExtendedLifetime((watcher, launcherExit)) { dispatchMain() }
}

/// Follows which processes use the microphone without asking Core Audio about
/// every process every second. Core Audio announces a process starting or
/// stopping audio of any kind, but not input on its own, so only processes
/// already running audio are asked about the microphone, once a second.
@available(macOS 14, *)
private final class MicWatcher {
    let queue = DispatchQueue(label: "mic-monitor", autoreleaseFrequency: .workItem)
    private var tracker: MicUseTracker
    private var processes: [AudioObjectID: (pid: pid_t, listener: AudioObjectPropertyListenerBlock)] = [:]
    private var running: Set<AudioObjectID> = []
    private var poll: DispatchSourceTimer?

    private static let runningAddress = AudioObjectPropertyAddress(
        mSelector: kAudioProcessPropertyIsRunning,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )

    init(reportUnknown: Bool) {
        tracker = MicUseTracker(reportUnknown: reportUnknown)
    }

    func start() {
        queue.async { [self] in
            var list = CoreAudioProcesses.listAddress
            AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &list, queue) { [weak self] _, _ in
                self?.sync()
            }
            sync()
        }
    }

    /// Follows the process list: a listener on each new process, none left on a gone one.
    private func sync() {
        let objects = Set(CoreAudioProcesses.objects())
        for object in Set(processes.keys).subtracting(objects) {
            var addr = Self.runningAddress
            if let gone = processes.removeValue(forKey: object) {
                AudioObjectRemovePropertyListenerBlock(object, &addr, queue, gone.listener)
            }
            running.remove(object)
        }
        for object in objects.subtracting(processes.keys) {
            guard let pid = CoreAudioProcesses.pid(of: object) else { continue }
            let listener: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
                self?.runningChanged(object)
            }
            var addr = Self.runningAddress
            guard AudioObjectAddPropertyListenerBlock(object, &addr, queue, listener) == noErr else { continue }
            processes[object] = (pid, listener)
            if CoreAudioProcesses.isRunning(object, kAudioProcessPropertyIsRunning) {
                running.insert(object)
            }
        }
        update()
    }

    private func runningChanged(_ object: AudioObjectID) {
        guard processes[object] != nil else { return }
        if CoreAudioProcesses.isRunning(object, kAudioProcessPropertyIsRunning) {
            running.insert(object)
        } else {
            running.remove(object)
        }
        update()
    }

    /// Reports what changed, and asks again in a second while anything runs audio.
    private func update() {
        var capturing: [pid_t: AudioObjectID] = [:]
        for object in running where CoreAudioProcesses.isRunning(object, kAudioProcessPropertyIsRunningInput) {
            if let pid = processes[object]?.pid { capturing[pid] = object }
        }
        let uses = tracker.update(capturing: Set(capturing.keys)) { pid in
            MicProcesses.app(pid: pid, object: capturing[pid])
        }
        for use in uses {
            printJSON(line(for: use))
        }
        if running.isEmpty {
            poll?.cancel()
            poll = nil
        } else if poll == nil {
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + 1, repeating: 1, leeway: .milliseconds(250))
            timer.setEventHandler { [weak self] in self?.update() }
            timer.resume()
            poll = timer
        }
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
    /// The bundle id and name of the app behind a process: the app macOS holds
    /// responsible for it, so a browser's helper reads as the browser. Humla's
    /// own processes resolve to nothing.
    static func app(pid: pid_t, object: AudioObjectID?) -> (id: String?, name: String?) {
        if Responsibility.isHumla(pid) { return (nil, nil) }
        let path = executablePath(pid)
        for candidate in [Responsibility.responsible(for: pid).flatMap(executablePath), path] {
            if let candidate, let app = app(containing: candidate) { return app }
        }
        // coreaudiod knows the client's bundle id even for a daemon outside any app.
        let name = path.map { ($0 as NSString).lastPathComponent }
        if let object, let id = bundleID(of: object) { return (id, name) }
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

    /// The outermost app bundle holding `path`, read from its Info.plist: a
    /// helper's executable lives inside its app's bundle.
    private static func app(containing path: String) -> (id: String?, name: String?)? {
        guard let range = path.range(of: ".app/") else { return nil }
        let url = URL(fileURLWithPath: String(path[..<range.lowerBound]) + ".app")
        guard let info = CFBundleCopyInfoDictionaryForURL(url as CFURL) as? [String: Any],
              let id = info["CFBundleIdentifier"] as? String else { return nil }
        let name = info["CFBundleDisplayName"] as? String
            ?? info["CFBundleName"] as? String
            ?? url.deletingPathExtension().lastPathComponent
        return (id, name)
    }
}
