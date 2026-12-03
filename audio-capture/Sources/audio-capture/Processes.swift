import CoreAudio
import Foundation

/// The process macOS holds responsible for another: an app for its helpers and
/// WebKit processes, any other process for itself.
enum Responsibility {
    private typealias ResponsiblePID = @convention(c) (pid_t) -> pid_t
    private static let responsiblePID: ResponsiblePID? = {
        guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return nil }
        return unsafeBitCast(sym, to: ResponsiblePID.self)
    }()

    static func responsible(for pid: pid_t) -> pid_t? {
        guard let responsible = responsiblePID?(pid), responsible > 0 else { return nil }
        return responsible
    }

    /// This sidecar, the app that launched it, the app's other sidecars, and
    /// every process macOS holds the app responsible for (its WebKit content
    /// and GPU processes).
    static func isHumla(_ pid: pid_t) -> Bool {
        let app = getppid()
        if pid == getpid() || pid == app { return true }
        guard app > 1 else { return false }
        return responsible(for: pid) == app || parent(of: pid) == app
    }

    static func parent(of pid: pid_t) -> pid_t? {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
        return pid_t(info.pbi_ppid)
    }

    /// Whether the app that launched this sidecar, `original`, is gone: macOS
    /// hands an orphan to launchd (PID 1).
    static func launcherGone(original: pid_t) -> Bool {
        let current = getppid()
        return current == 1 || (original != 1 && current != original)
    }
}

/// Every process Core Audio knows as a client.
@available(macOS 14, *)
enum CoreAudioProcesses {
    static let listAddress = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )

    /// Each process object with its PID.
    static func all() -> [(object: AudioObjectID, pid: pid_t)] {
        objects().compactMap { object in pid(of: object).map { (object, $0) } }
    }

    static func objects() -> [AudioObjectID] {
        let system = AudioObjectID(kAudioObjectSystemObject)
        var addr = listAddress
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
        var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &addr, 0, nil, &size, &objects) == noErr else { return [] }
        return objects
    }

    static func pid(of object: AudioObjectID) -> pid_t? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyPID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var pid: pid_t = 0
        var size = UInt32(MemoryLayout<pid_t>.size)
        guard AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &pid) == noErr else { return nil }
        return pid
    }

    /// `selector` is `kAudioProcessPropertyIsRunning`, `…IsRunningInput` or `…IsRunningOutput`.
    static func isRunning(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> Bool {
        var addr = AudioObjectPropertyAddress(
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var running: UInt32 = 0
        var size = UInt32(MemoryLayout<UInt32>.size)
        return AudioObjectGetPropertyData(object, &addr, 0, nil, &size, &running) == noErr && running != 0
    }
}
