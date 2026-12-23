/// What the mic monitor reports.
public enum MicUse: Equatable {
    /// `already`: it was on the microphone at the first look, so since when is unknown.
    case start(MeetingApp, pid: Int32, already: Bool)
    case stop(MeetingApp, pid: Int32)
    /// An app off the allowlist, once per run: no process and no time, so it
    /// can name a missing meeting app but never says when anything used the mic.
    case unknown(id: String, name: String?)
}

/// Turns the set of processes using the microphone, polled over time, into
/// start and stop reports for meeting apps. Other apps report nothing, except
/// as `unknown` when asked to.
public struct MicUseTracker {
    /// Humla and its sidecars (`no.humla.app.audio-capture`).
    private static let humla = "no.humla.app"
    private let reportUnknown: Bool
    private var active: [Int32: MeetingApp?] = [:]
    private var hasLooked = false
    private var reported: Set<String> = []

    public init(reportUnknown: Bool) {
        self.reportUnknown = reportUnknown
    }

    /// - `capturing`: the processes capturing the microphone now.
    /// - `resolve`: a process's bundle id and name, asked once per new process.
    public mutating func update(
        capturing: Set<Int32>,
        resolve: (Int32) -> AppIdentity
    ) -> [MicUse] {
        var reports: [MicUse] = []
        for pid in capturing.subtracting(active.keys).sorted() {
            let identity = resolve(pid)
            let id = identity.id?.hasPrefix(MicUseTracker.humla) == true ? nil : identity.id
            let app = id.flatMap(MeetingApps.match)
            active[pid] = app
            if let app {
                reports.append(.start(app, pid: pid, already: !hasLooked))
            } else if reportUnknown, let id, reported.insert(id).inserted {
                reports.append(.unknown(id: id, name: identity.name))
            }
        }
        for pid in Set(active.keys).subtracting(capturing).sorted() {
            if let app = active.removeValue(forKey: pid) ?? nil {
                reports.append(.stop(app, pid: pid))
            }
        }
        hasLooked = true
        return reports
    }
}
