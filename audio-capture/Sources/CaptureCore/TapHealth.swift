/// Whether a process tap has gone deaf: no buffers, or exact zeros, while
/// another process runs audio output. Its clocks run only while something plays
/// and restart when a new process starts. A process can write exact zeros, which
/// no rebuild fixes, so once a rebuilt tap is as silent as the last with the same
/// processes playing, silence stops counting until a new process plays or a
/// sound arrives. Only a sound the current tap carried resets the backoff.
public struct TapHealth {
    public enum Reason: Equatable { case stalled, silent }
    public enum Decision: Equatable { case keep, rebuild(Reason) }

    public static let stallSeconds: Double = 3
    public static let silentSeconds: Double = 8
    public static let backoffFloor: Double = 30
    public static let backoffCeiling: Double = 600

    private var builtAt: Double
    private var backoff = TapHealth.backoffFloor
    private var nextRebuild = 0.0
    private var players: Set<UInt32> = []
    private var playingSince: Double?
    private var silentRebuildFor: Set<UInt32>?
    private var silenceGivenUpFor: Set<UInt32>?

    public init(builtAt: Double) {
        self.builtAt = builtAt
    }

    /// A new tap is not judged on what came before it.
    public mutating func built(at t: Double) {
        builtAt = t
    }

    /// - `lastBuffer`: host seconds of the latest buffer.
    /// - `lastSignal`: host seconds of the latest buffer with a non-zero sample.
    /// - `players`: the other processes running audio output now.
    public mutating func check(now: Double, lastBuffer: Double, lastSignal: Double, players: Set<UInt32>) -> Decision {
        let joined = !players.isSubset(of: self.players)
        self.players = players
        if players.isEmpty {
            playingSince = nil
        } else if joined {
            playingSince = now
        }
        if let given = silenceGivenUpFor, !players.isSubset(of: given) { silenceGivenUpFor = nil }
        guard let since = playingSince else { return .keep }

        let heard = lastSignal > builtAt
        if heard {
            silentRebuildFor = nil
            silenceGivenUpFor = nil
        }
        let from = max(builtAt, since)
        let stalled = now - max(lastBuffer, from) > Self.stallSeconds
        let silent = now - max(lastSignal, from) >= Self.silentSeconds
        if !stalled {
            if !silent {
                if heard {
                    backoff = Self.backoffFloor
                    nextRebuild = 0
                }
                return .keep
            }
            if silenceGivenUpFor != nil { return .keep }
            if let tried = silentRebuildFor, players.isSubset(of: tried) {
                silenceGivenUpFor = tried
                return .keep
            }
        }

        guard now >= nextRebuild else { return .keep }
        nextRebuild = now + backoff
        backoff = min(backoff * 2, Self.backoffCeiling)
        if stalled { return .rebuild(.stalled) }
        silentRebuildFor = players
        return .rebuild(.silent)
    }
}
