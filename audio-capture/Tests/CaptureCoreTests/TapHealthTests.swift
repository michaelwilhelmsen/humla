import Testing
@testable import CaptureCore

/// Runs the 2 s health poll from `from` to `to` against a tap that delivers a
/// buffer at every poll while `delivering` says so, carrying signal while
/// `signal` says so, with `players` playing. Returns the times it rebuilt.
private func simulate(
    _ health: inout TapHealth,
    from: Double = 2, to: Double,
    players: (Double) -> Set<UInt32>,
    delivering: (Double) -> Bool = { _ in true },
    signal: (Double) -> Bool = { _ in false },
    lastBuffer: inout Double, lastSignal: inout Double
) -> [Double] {
    var rebuilds: [Double] = []
    var t = from
    while t <= to {
        if delivering(t) { lastBuffer = t }
        if signal(t) { lastSignal = t }
        switch health.check(now: t, lastBuffer: lastBuffer, lastSignal: lastSignal, players: players(t)) {
        case .rebuild:
            rebuilds.append(t)
            health.built(at: t)
            lastBuffer = t
        default:
            break
        }
        t += 2
    }
    return rebuilds
}

@Test func fiftyMinutesOfExactZerosFromOneProcessRebuildOnce() {
    // A process runs output and writes exact zeros from 78 s to 51.8 min.
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 31.0
    let rebuilds = simulate(
        &health, to: 3108,
        players: { $0 >= 78 ? [42] : [] },
        delivering: { $0 >= 78 },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    #expect(rebuilds.count == 1)
}

@Test func aNewTapsGraceDoesNotResetTheBackoff() {
    // A tap that keeps stalling: each rebuild waits twice as long as the last.
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    let rebuilds = simulate(
        &health, to: 400,
        players: { _ in [42] },
        delivering: { _ in false },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    let gaps = zip(rebuilds.dropFirst(), rebuilds).map { $0 - $1 }
    // The first poll to see the process playing is at 2 s.
    #expect(rebuilds.first == 6)
    #expect(gaps == [30, 60, 120])
}

@Test func aTapThatComesBackWithSignalResetsTheBackoff() {
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    // Stalls twice, then the third tap delivers sound until 300 s.
    let rebuilds = simulate(
        &health, to: 340,
        players: { _ in [42] },
        delivering: { $0 >= 40 && $0 < 300 },
        signal: { $0 >= 40 && $0 < 300 },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    // After the sound, the next stalls are the floor apart again.
    #expect(rebuilds == [6, 36, 302, 332])
}

@Test func timeWhenNothingPlayedDoesNotCountAsSilence() {
    // Nothing plays for 28.9 min, then playback starts.
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    let rebuilds = simulate(
        &health, to: 1800,
        players: { $0 >= 1734 ? [42] : [] },
        delivering: { $0 >= 1736 },
        signal: { $0 >= 1736 },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    #expect(rebuilds.isEmpty)
}

@Test func silenceIsTriedAgainWhenAnotherProcessStartsPlaying() {
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    let rebuilds = simulate(
        &health, to: 200,
        players: { $0 < 100 ? [42] : [42, 7] },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    // The newcomer gets its own 8 s to be heard first.
    #expect(rebuilds == [10, 108])
}

@Test func nothingPlayingNeverRebuilds() {
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    let rebuilds = simulate(
        &health, to: 600,
        players: { _ in [] },
        delivering: { _ in false },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    #expect(rebuilds.isEmpty)
}

@Test func aStallStillRebuildsAfterSilenceWasGivenUp() {
    var health = TapHealth(builtAt: 0)
    var lastBuffer = 0.0, lastSignal = 0.0
    let rebuilds = simulate(
        &health, to: 300,
        players: { _ in [42] },
        delivering: { $0 < 200 },
        lastBuffer: &lastBuffer, lastSignal: &lastSignal
    )
    // One rebuild for the silence, then stalls on the backoff it left.
    #expect(rebuilds == [10, 202, 262])
}

@Test func aRebuildSaysWhetherTheTapStalledOrWentSilent() {
    var health = TapHealth(builtAt: 0)
    _ = health.check(now: 2, lastBuffer: 2, lastSignal: 0, players: [42])
    #expect(health.check(now: 10, lastBuffer: 10, lastSignal: 0, players: [42]) == .rebuild(.silent))
    health.built(at: 10)
    #expect(health.check(now: 50, lastBuffer: 45, lastSignal: 0, players: [42]) == .rebuild(.stalled))
}
