import Foundation
import HumlaEchoLive

/// Cancels the system audio's echo out of the mic before it is cut into chunks
/// for transcription, so the far end's voice doesn't land under "You". The
/// full mic recording stays raw. Every mic sample pushed reaches `write` once,
/// in order, up to two seconds later while the system stream catches up.
final class LiveEcho {
    private let queue = DispatchQueue(label: "live.echo", qos: .userInitiated)
    private let handle: OpaquePointer
    private let write: ([Float]) -> Void
    private var finished = false
    /// About the size of a mic tap buffer, so the chunker's silence detection
    /// sees the same granularity it did on the raw mic.
    private var out = [Float](repeating: 0, count: 1024)

    /// `seedLagMs`: where cancelling starts before a lag is measured.
    init?(sampleRate: Double, seedLagMs: Double, write: @escaping ([Float]) -> Void) {
        guard let h = humla_echo_live_new(UInt32(sampleRate)) else { return nil }
        handle = h
        self.write = write
        humla_echo_live_seed(h, seedLagMs)
    }

    func pushMic(_ samples: [Float]) {
        queue.async { [self] in
            guard !finished else { return }
            samples.withUnsafeBufferPointer { humla_echo_live_push_mic(handle, $0.baseAddress, $0.count) }
            drain()
        }
    }

    func pushSys(_ samples: [Float]) {
        queue.async { [self] in
            guard !finished else { return }
            samples.withUnsafeBufferPointer { humla_echo_live_push_sys(handle, $0.baseAddress, $0.count) }
            drain()
        }
    }

    /// Writes the rest of the mic, after every push made before this call.
    /// Returns the canceller's report as JSON; later pushes are dropped.
    func finish() -> String {
        queue.sync {
            guard !finished else { return "{}" }
            finished = true
            humla_echo_live_finish(handle)
            drain()
            let need = humla_echo_live_report(handle, nil, 0)
            var text = [CChar](repeating: 0, count: need + 1)
            humla_echo_live_report(handle, &text, text.count)
            humla_echo_live_free(handle)
            return String(cString: text)
        }
    }

    private func drain() {
        while true {
            let n = out.withUnsafeMutableBufferPointer {
                humla_echo_live_pull(handle, $0.baseAddress, $0.count)
            }
            if n > 0 { write(Array(out[0..<n])) }
            if n < out.count { return }
        }
    }
}
