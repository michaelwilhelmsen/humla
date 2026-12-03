import Foundation

/// Frames per second of every WAV the sidecar writes.
public let placementRate: Double = 16_000

/// A buffer whose timestamp lands more than this far from where the stream's
/// frames say it should is a gap (later) or an overlap (earlier) rather than
/// jitter. `capture_timing` counts by it, and `StreamPlacer` re-anchors on it.
public let deliveryGapThreshold: Double = 0.005

/// Pauses on the host clock, shared by both streams so a pause comes out of
/// both timelines by the same amount.
public final class PauseClock {
    private let lock = NSLock()
    private var spans: [(start: Double, end: Double?)] = []

    public init() {}

    public func pause(at t: Double) {
        lock.lock()
        defer { lock.unlock() }
        if spans.last.map({ $0.end == nil }) == true { return }
        spans.append((t, nil))
    }

    public func resume(at t: Double) {
        lock.lock()
        defer { lock.unlock() }
        guard let last = spans.last, last.end == nil else { return }
        spans[spans.count - 1].end = max(t, last.start)
    }

    /// Seconds of pause that ended at or before `stamp`, or nil when `stamp`
    /// falls inside a pause.
    public func pausedBefore(_ stamp: Double) -> Double? {
        lock.lock()
        defer { lock.unlock() }
        var total = 0.0
        for span in spans {
            guard let end = span.end else {
                return stamp >= span.start ? nil : total
            }
            if stamp >= end {
                total += end - span.start
            } else if stamp >= span.start {
                return nil
            }
        }
        return total
    }
}

/// Where one converted buffer goes in its stream's WAV.
public struct Placement: Equatable {
    /// Zero frames to write before it.
    public let silence: Int
    /// Leading frames of it to leave out, already written over.
    public let skip: Int
    /// The frame its first written frame lands at.
    public let frame: Int

    public init(silence: Int, skip: Int, frame: Int) {
        self.silence = silence
        self.skip = skip
        self.frame = frame
    }
}

/// Places one stream's converted audio at the frame its host-time stamp says
/// it belongs at, on an epoch both streams share, so index i of the mic WAV
/// and of the system WAV is the same instant.
///
/// An interval is anchored at its first stamp and then advances by the frames
/// the converter hands back. A converter holds back a few ms of every input
/// until the next one arrives, so its output starts before its input's stamp:
/// placing each output at its own input's stamp would shift the stream by that
/// backlog. The backlog is known from the counts, and taken off when anchoring.
public final class StreamPlacer {
    private let epoch: Double
    private let pauses: PauseClock
    private let rate: Double
    private let threshold: Double
    private let lock = NSLock()

    private var written = 0
    private var anchorFrame: Int?
    private var anchorStamp = 0.0
    private var outSinceAnchor = 0
    private var inSecondsSinceAnchor = 0.0
    private var converterIn = 0.0
    private var converterOut = 0

    public init(epoch: Double, pauses: PauseClock, rate: Double = placementRate, threshold: Double = deliveryGapThreshold) {
        self.epoch = epoch
        self.pauses = pauses
        self.rate = rate
        self.threshold = threshold
    }

    /// Frames written so far, silence included: the WAV's length.
    public var position: Int {
        lock.lock()
        defer { lock.unlock() }
        return written
    }

    /// The next buffer anchors where its stamp says, as after a resume.
    public func openInterval() {
        lock.lock()
        anchorFrame = nil
        lock.unlock()
    }

    /// A new converter holds nothing back yet; the old one's backlog is lost.
    public func converterReplaced() {
        lock.lock()
        anchorFrame = nil
        converterIn = 0
        converterOut = 0
        lock.unlock()
    }

    /// Where `frames` converted from one input buffer go.
    ///
    /// - `stamp`: host seconds of the input's first frame, nil if it had none.
    /// - `arrival`: host seconds when it was received.
    /// - `inFrames` / `inRate`: the input's length at its own rate.
    ///
    /// Nil when the input was stamped inside a pause: nothing is written.
    public func place(frames: Int, stamp: Double?, arrival: Double, inFrames: Int, inRate: Double) -> Placement? {
        lock.lock()
        defer { lock.unlock() }
        let inSeconds = inRate > 0 ? Double(inFrames) / inRate : 0
        let backlog = max(0, Int((converterIn * rate).rounded()) - converterOut)
        converterIn += inSeconds
        converterOut += frames

        // A stamp from before the capture began or from the future is wrong.
        // Without one, the input began about its own length before it arrived.
        let trusted = stamp.flatMap { $0 >= epoch - 1 && $0 <= arrival + 0.01 ? $0 : nil }
        let at = trusted ?? (arrival - inSeconds)
        guard let paused = pauses.pausedBefore(at) else {
            anchorFrame = nil
            return nil
        }

        let expected = anchorStamp + inSecondsSinceAnchor
        let drifted = trusted.map { abs($0 - expected) > threshold } ?? false
        if anchorFrame == nil || drifted {
            anchorFrame = Int(((at - epoch - paused) * rate).rounded()) - backlog
            anchorStamp = at
            outSinceAnchor = 0
            inSecondsSinceAnchor = 0
        }
        let intended = anchorFrame! + outSinceAnchor
        outSinceAnchor += frames
        inSecondsSinceAnchor += inSeconds

        let silence = max(0, intended - written)
        let skip = min(frames, max(0, written - intended))
        let frame = written + silence
        written = frame + frames - skip
        return Placement(silence: silence, skip: skip, frame: frame)
    }

    /// Where a converter's flushed tail goes: straight after what's written.
    public func placeTail(frames: Int) -> Placement {
        lock.lock()
        defer { lock.unlock() }
        let p = Placement(silence: 0, skip: 0, frame: written)
        written += frames
        converterOut += frames
        return p
    }
}
