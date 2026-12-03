import Testing
@testable import CaptureCore

/// A converter that hands back each input at 16 kHz, holding back `held`
/// frames of it until the next input arrives, as AVAudioConverter does in its
/// default prime mode.
private struct FakeConverter {
    let held: Int
    var backlog = 0

    /// Frames handed back for an input of `outEquivalent` 16 kHz frames.
    mutating func convert(_ outEquivalent: Int) -> Int {
        let available = backlog + outEquivalent
        let out = max(0, available - held)
        backlog = available - out
        return out
    }

    mutating func flush() -> Int {
        defer { backlog = 0 }
        return backlog
    }
}

private let inRate = 48_000.0

/// Feeds `seconds` of input in `piece`-second buffers starting at `stamp`,
/// and returns every placement in order.
private func feed(
    _ placer: StreamPlacer, _ conv: inout FakeConverter,
    from stamp: Double, seconds: Double, piece: Double = 0.1, arrivalLag: Double = 0.1
) -> [Placement] {
    var out: [Placement] = []
    var t = stamp
    let count = Int((seconds / piece).rounded())
    for _ in 0..<count {
        let frames = conv.convert(Int((piece * 16_000).rounded()))
        if let p = placer.place(
            frames: frames, stamp: t, arrival: t + arrivalLag,
            inFrames: Int((piece * inRate).rounded()), inRate: inRate
        ) {
            out.append(p)
        }
        t += piece
    }
    return out
}

@Test func theFirstBufferLandsAtItsStampAfterALeadingPad() {
    let placer = StreamPlacer(epoch: 10.0, pauses: PauseClock())
    let p = placer.place(frames: 1600, stamp: 10.3, arrival: 10.4, inFrames: 4800, inRate: inRate)
    #expect(p == Placement(silence: 4800, skip: 0, frame: 4800))
    #expect(placer.position == 6400)
}

@Test func aSteadyStreamLandsFrameForFrame() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 0)
    let placements = feed(placer, &conv, from: 0.5, seconds: 10)
    #expect(placements.first?.silence == 8000)
    #expect(placements.dropFirst().allSatisfy { $0.silence == 0 && $0.skip == 0 })
    #expect(placer.position == 8000 + 160_000)
}

@Test func theConvertersHoldBackDoesNotShiftTheStream() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 160)
    let placements = feed(placer, &conv, from: 1.0, seconds: 5)
    // The first output starts with the first input frame, the rest follow on.
    #expect(placements.first?.frame == 16_000)
    #expect(placements.dropFirst().allSatisfy { $0.silence == 0 && $0.skip == 0 })
    let tail = placer.placeTail(frames: conv.flush())
    #expect(tail.frame + 160 == 16_000 + 80_000)
    #expect(placer.position == 16_000 + 80_000)
}

@Test func threeHundredSmallGapsAccumulateNoShift() {
    // ee26f7b9: a tap rebuilt every 9.9 s, 70 ms dark each time.
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 160)
    var stamp = 0.3
    for k in 0..<300 {
        let placements = feed(placer, &conv, from: stamp, seconds: 9.9)
        // Each interval's first new frame lands where its stamp says; after the
        // first, the converter's 160 held frames come out ahead of it.
        let held = k == 0 ? 0 : 160
        #expect(placements[0].frame + held == Int((stamp * 16_000).rounded()))
        stamp += 9.9 + 0.07
    }
    let end = Int(((stamp - 0.07) * 16_000).rounded())
    #expect(abs(placer.position + conv.backlog - end) <= 1)
}

@Test func aGapIsFilledWithSilence() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 0)
    _ = feed(placer, &conv, from: 0, seconds: 1)
    let after = feed(placer, &conv, from: 1.25, seconds: 1)
    #expect(after.first == Placement(silence: 4000, skip: 0, frame: 20_000))
}

@Test func anOverlapIsDropped() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 0)
    _ = feed(placer, &conv, from: 0, seconds: 1)
    let after = feed(placer, &conv, from: 0.98, seconds: 0.1)
    #expect(after.first == Placement(silence: 0, skip: 320, frame: 16_000))
    #expect(placer.position == 16_000 + 1600 - 320)
}

@Test func jitterUnderTheThresholdNeverMovesAFrame() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    let jitter = [0, 0.003, -0.004, 0.0045, -0.002, 0.001, -0.0049]
    for k in 0..<100 {
        let stamp = 1 + Double(k) * 0.1 + jitter[k % jitter.count]
        let p = placer.place(frames: 1600, stamp: stamp, arrival: stamp + 0.1, inFrames: 4800, inRate: inRate)
        if k == 0 { #expect(p?.frame == 16_000) }
        if k > 0 { #expect(p == Placement(silence: 0, skip: 0, frame: 16_000 + k * 1600)) }
    }
}

@Test func aPauseIsTakenOutOfTheTimeline() {
    let pauses = PauseClock()
    let placer = StreamPlacer(epoch: 0, pauses: pauses)
    var conv = FakeConverter(held: 0)
    _ = feed(placer, &conv, from: 0, seconds: 1)
    pauses.pause(at: 1.0)
    pauses.resume(at: 3.0)
    placer.openInterval()
    let after = feed(placer, &conv, from: 3.05, seconds: 0.5)
    #expect(after.first == Placement(silence: 800, skip: 0, frame: 16_800))
}

@Test func aBufferStampedInsideAPauseIsDropped() {
    let pauses = PauseClock()
    let placer = StreamPlacer(epoch: 0, pauses: pauses)
    var conv = FakeConverter(held: 0)
    _ = feed(placer, &conv, from: 0, seconds: 1)
    pauses.pause(at: 1.0)
    let straggler = placer.place(frames: 1600, stamp: 1.02, arrival: 1.1, inFrames: 4800, inRate: inRate)
    #expect(straggler == nil)
    #expect(placer.position == 16_000)
}

@Test func aStampLaterThanItsArrivalIsNotTrusted() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    let p = placer.place(frames: 1600, stamp: 3600, arrival: 1.0, inFrames: 4800, inRate: inRate)
    // Placed by its arrival, less its 0.1 s length.
    #expect(p == Placement(silence: 14_400, skip: 0, frame: 14_400))
}

@Test func anUnstampedFirstBufferIsPlacedFromItsArrivalLessItsLength() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    let first = placer.place(frames: 1600, stamp: nil, arrival: 1.1, inFrames: 4800, inRate: inRate)
    #expect(first?.frame == 16_000)
    // The stamps that follow agree with it, so nothing is dropped.
    let next = placer.place(frames: 1600, stamp: 1.1, arrival: 1.2, inFrames: 4800, inRate: inRate)
    #expect(next == Placement(silence: 0, skip: 0, frame: 17_600))
}

@Test func aBufferWithoutAStampFollowsOnFromTheLast() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    _ = placer.place(frames: 1600, stamp: 0.5, arrival: 0.6, inFrames: 4800, inRate: inRate)
    let p = placer.place(frames: 1600, stamp: nil, arrival: 0.9, inFrames: 4800, inRate: inRate)
    #expect(p == Placement(silence: 0, skip: 0, frame: 9600))
}

@Test func aReplacedConverterAnchorsAgainWithNothingHeld() {
    let placer = StreamPlacer(epoch: 0, pauses: PauseClock())
    var conv = FakeConverter(held: 160)
    _ = feed(placer, &conv, from: 0, seconds: 1)
    // The old converter's 160 held frames are lost with it.
    placer.converterReplaced()
    var fresh = FakeConverter(held: 160)
    let after = feed(placer, &fresh, from: 1.0, seconds: 0.5)
    #expect(after.first == Placement(silence: 160, skip: 0, frame: 16_000))
}

@Test func pausesCountOnlyOnceTheyHaveEnded() {
    let pauses = PauseClock()
    pauses.pause(at: 5)
    #expect(pauses.pausedBefore(4) == 0)
    #expect(pauses.pausedBefore(6) == nil)
    pauses.resume(at: 8)
    #expect(pauses.pausedBefore(7.9) == nil)
    #expect(pauses.pausedBefore(8) == 3)
    pauses.pause(at: 10)
    pauses.resume(at: 11)
    #expect(pauses.pausedBefore(12) == 4)
    #expect(pauses.pausedBefore(9) == 3)
}
