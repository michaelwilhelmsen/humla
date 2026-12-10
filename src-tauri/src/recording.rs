use crate::interface_language::errors::ErrorText;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::process::Child;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

pub type Inflight = Arc<Mutex<Vec<JoinHandle<()>>>>;

/// Bounded ring of recent transcript words. Used as Whisper's `initial_prompt`
/// so each chunk decodes with knowledge of what was just said — sentence
/// continuity, proper-noun spelling, and a real prior context that suppresses
/// silence-driven hallucinations like "Thanks for watching".
pub struct TranscriptTrail {
    words: VecDeque<String>,
    capacity: usize,
}

impl TranscriptTrail {
    pub fn new(capacity: usize) -> Self {
        Self {
            words: VecDeque::with_capacity(capacity),
            capacity,
        }
    }

    pub fn push(&mut self, text: &str) {
        for w in text.split_whitespace() {
            if self.words.len() == self.capacity {
                self.words.pop_front();
            }
            self.words.push_back(w.to_string());
        }
        self.collapse_trailing_repetition();
    }

    // Collapse any trailing pair of identical N-grams down to a single copy.
    // Whisper's repetition pathology produces output like "X? X? X? X? X?",
    // and feeding that back as `initial_prompt` for the next chunk biases
    // decoding toward more of the same — the loop becomes self-sustaining.
    // Iteratively dropping trailing repeats breaks the feedback even if a bad
    // chunk slipped past the per-chunk repetition filter.
    fn collapse_trailing_repetition(&mut self) {
        loop {
            let mut collapsed = false;
            for phrase_len in 1..=7 {
                let n = self.words.len();
                if n < phrase_len * 2 {
                    continue;
                }
                let mut equal = true;
                for i in 0..phrase_len {
                    if self.words[n - phrase_len + i].to_lowercase()
                        != self.words[n - 2 * phrase_len + i].to_lowercase()
                    {
                        equal = false;
                        break;
                    }
                }
                if equal {
                    for _ in 0..phrase_len {
                        self.words.pop_back();
                    }
                    collapsed = true;
                    break;
                }
            }
            if !collapsed {
                return;
            }
        }
    }

    pub fn as_prompt(&self) -> Option<String> {
        if self.words.is_empty() {
            None
        } else {
            Some(self.words.iter().cloned().collect::<Vec<_>>().join(" "))
        }
    }

    pub fn clear(&mut self) {
        self.words.clear();
    }
}

impl Default for TranscriptTrail {
    fn default() -> Self {
        // 150 words ≈ ~200 Whisper tokens, which fits inside the 224-token
        // prompt budget alongside ~50 tokens of custom vocabulary.
        Self::new(150)
    }
}

/// Which audio stream a chunk came from. The mic stream is always the user
/// (we label its chunks "You" without diarization). The system stream
/// captures remote participants on calls; we run the offline diarizer on it
/// to separate multiple remote speakers. In-person meetings produce only
/// mic chunks (system is silent → no chunks emitted) and the diarizer runs
/// on the mic stream instead so multiple humans in the same room get
/// distinct labels.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, serde::Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChunkSource {
    /// A sidecar event with no `source` is read as mic, the stream that always exists.
    #[default]
    Mic,
    Sys,
}

impl ChunkSource {
    /// The wire name, as the sidecar spells it.
    pub fn as_str(self) -> &'static str {
        match self {
            ChunkSource::Mic => "mic",
            ChunkSource::Sys => "sys",
        }
    }
}

/// Per-chunk word timing relative to the chunk's start. Populated by the
/// local Whisper path's token-level timestamps; empty when transcribe
/// came from a provider that doesn't expose word data (current OpenAI
/// API for the chunk-streaming flow). Word `start_ms` / `end_ms` are
/// **chunk-relative** — add the parent ChunkRecord's start_ms to map
/// back into stream-absolute time.
#[derive(Clone, Debug)]
pub struct ChunkWord {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Per-chunk metadata captured during recording. The diarization step needs
/// to align speaker segments (timestamps relative to the per-source full
/// recording WAV) against chunk-level transcripts; this log holds the link
/// between "chunk N's text", which source it came from, and where it sits
/// on that source's timeline.
#[derive(Clone, Debug)]
pub struct ChunkRecord {
    pub source: ChunkSource,
    pub start_ms: u64,
    pub text: String,
    pub words: Vec<ChunkWord>,
    /// What the STT provider thought this chunk was spoken in, when it
    /// says at all (issue #167). Per-chunk rather than per-recording
    /// because a 2-second "mm-hm" detects as anything — the post-stop
    /// vote in `majority_language` is what turns these into an answer.
    pub detected_language: Option<String>,
}


/// What happens to each chunk a capture produces — the one axis on which live
/// recording, a "Transcribe manually" capture and a deferred replay differ.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum SinkMode {
    /// The live capture slot. Each finished chunk appends to `note.transcript`
    /// and emits `transcript_replaced`, so the user watches the transcript
    /// build — skipped once the slot no longer belongs to that note, since the
    /// post-stop rewrite is about to land.
    #[default]
    Live,
    /// A capture that never reaches a provider as it runs: the "Transcribe
    /// manually" setting (#146). The audio is still chunked and written, and
    /// the take's full streams are still retained — nothing is transcribed
    /// until the note's Transcribe action asks for it.
    Deferred,
    /// A deferred replay of one already-recorded take's retained audio (#146).
    /// Chunks accumulate in this sink's own log and the note's transcript is
    /// left alone until the diarize pass rebuilds it from every session's
    /// timeline (ADR-0004) — so a replay that dies half-way leaves no text
    /// behind that no timeline accounts for.
    ///
    /// `source` re-tags every chunk the sidecar reports. Its `--import` mode
    /// always writes through the mic writers, and a replay covers one retained
    /// stream at a time, so the source is the caller's knowledge rather than
    /// the sidecar's.
    Replay { source: ChunkSource },
}

/// Where one capture's chunks go, and how they get there.
///
/// Live recording and a deferred replay run the *same* chunk pipeline. They
/// differ only in whose rolling context a chunk decodes against, which log it
/// lands in, and whether the note's transcript moves as it goes. Holding that
/// in one shared value is what lets a deferred replay run without occupying
/// the single live-capture slot — the thing that would otherwise block the
/// user from starting a new recording while an hour of audio transcribes.
#[derive(Clone)]
pub struct CaptureSink {
    // Per-source rolling context windows of the last ~150 committed words.
    // Fed to Whisper's `initial_prompt` for every chunk so decoding stays
    // anchored to its own stream rather than mixing the user's side with
    // the remote side's vocabulary, which would harm proper-noun spelling
    // and pull each Whisper invocation toward the wrong language.
    pub mic_trail: Arc<Mutex<TranscriptTrail>>,
    pub sys_trail: Arc<Mutex<TranscriptTrail>>,
    // Per-chunk metadata. Read by the offline diarization pass to align
    // FluidAudio's speaker segments back to the chunks the user saw stream in.
    pub chunk_log: Arc<Mutex<Vec<ChunkRecord>>>,
    // Paths to the per-source full-recording WAV files the sidecar wrote.
    // Consumed by the diarization pass, then deleted alongside the temp dir.
    // Either may be `None` if its source produced no audio (mic permission
    // denied, no system audio active for the whole recording, etc).
    pub mic_full_wav_path: Arc<Mutex<Option<PathBuf>>>,
    pub sys_full_wav_path: Arc<Mutex<Option<PathBuf>>>,
    // Longest full-recording stream this capture wrote, in ms, as the sidecar
    // reported it on shutdown. The manifest's `duration_ms` normally comes from
    // the take's timeline, but a "Transcribe manually" take has no timeline at
    // finalise, so its length comes from here.
    //
    // Must be settled at capture time, never backfilled: `cloud-sync`'s
    // `push_session` derives a session's last-write-wins key from its start
    // time on the grounds that index / started_at / duration / streams never
    // change, so a corrected duration re-pushes under a byte-identical key.
    pub captured_duration_ms: Arc<Mutex<u64>>,
    // What the sidecar measured about the two streams' timing, reported once on
    // shutdown. Diagnostics only — see `CaptureTiming`. `None` until then, and
    // for an import or a replay, which run no live capture.
    pub capture_timing: Arc<Mutex<Option<CaptureTiming>>>,
    // How far the replay this sink belongs to has got, when it is one. `None`
    // for a live capture and for a "Transcribe manually" one: neither measures
    // its work in takes, and a live capture's progress is the transcript
    // arriving on screen.
    pub replay_progress: Option<Arc<Mutex<ReplayProgress>>>,
    pub mode: SinkMode,
}

/// One take's share of a replay's work. Each retained stream is its own pass
/// over the same audio, so a take that kept both costs twice its duration.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TakeWork {
    pub streams: u32,
    pub duration_ms: u64,
}

/// One named piece of work inside a stop or a replay. Both chains draw from
/// this one vocabulary because they run most of the same steps — the replay's
/// diarize half *is* the stop's — so the client maps one type.
///
/// A step belongs here only if it can run long enough to be worth a name: a
/// label that flashes is worse than none, which rules out
/// `record_detected_language`, `finalize_session`, the manifest writes and the
/// temp-dir cleanup. [`Phase`] is not this — it is where the single capture
/// slot is, and stays the outer bracket a step is reported inside.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Step {
    /// One take's audio through the provider. Replay only — a live capture
    /// transcribes as it records.
    Transcribing,
    /// Copying the capture's retained per-source WAVs out of the temp dir —
    /// tens of megabytes per stream.
    SavingAudio,
    /// Estimating where the speakers' echo lands in the mic and taking it out,
    /// before a take with a system stream is diarized. Once per take.
    RemovingEcho,
    /// One diarize sidecar pass per stream that carried speech. Two on a
    /// hybrid capture, run sequentially because the mic's speaker-count hint
    /// is derived from the system stream's result.
    Diarizing,
    /// Mixing the streams into the take's `playback.wav`, sample by sample.
    WritingPlayback,
    /// The cross-session unify pass — a second full diarize over every take's
    /// concatenated audio, for any note with two or more takes, and so
    /// plausibly the longest single step either chain runs.
    MatchingSpeakers,
}

/// A step's discrete position: which of how many units it is on. Rendered as
/// text beside the label; it never becomes the track's value, which stays
/// indeterminate for a counted step.
///
/// Below two units there is nothing to count, so `new` returns `None` and the
/// step is reported bare. `index` is clamped into `1..=count`, so a counter can
/// never read past its own total.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StepCounter {
    pub index: u32,
    pub count: u32,
}

impl StepCounter {
    pub fn new(index: u32, count: u32) -> Option<Self> {
        if count < 2 {
            return None;
        }
        Some(Self {
            index: index.clamp(1, count),
            count,
        })
    }
}

/// One announcement of a step: what is running, and where in the step's own
/// units it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StepReport {
    pub step: Step,
    pub counter: Option<StepCounter>,
}

impl StepReport {
    pub fn plain(step: Step) -> Self {
        Self { step, counter: None }
    }

    pub fn counted(step: Step, index: u32, count: u32) -> Self {
        Self {
            step,
            counter: StepCounter::new(index, count),
        }
    }
}

/// One report per stream a step actually has, numbered off how many that is —
/// never off a literal, so a stream that isn't there is not counted and a
/// third source would be.
///
/// Below two streams [`StepCounter::new`] returns `None`, so a lone stream is
/// named without a number.
pub fn stream_reports(step: Step, streams: u32) -> Vec<StepReport> {
    (1..=streams)
        .map(|i| StepReport::counted(step, i, streams))
        .collect()
}

/// The shape of one stop chain's work, settled by its post-stop snapshot
/// before any of the chain runs.
///
/// This and [`stop_steps`] / [`replay_steps`] state what each chain announces
/// and in what order. Test-only: the chains announce as they go rather than
/// walking a list, so the pair is kept in step with the emitting code by hand.
#[cfg(test)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StopShape {
    /// The capture ran with "Transcribe manually" on.
    pub deferred: bool,
    /// Full WAVs to copy out of the temp dir — zero when retention is off.
    pub retained_streams: u32,
    /// Both streams carried speech and both full WAVs are there, so the echo
    /// pass runs before the diarize.
    pub removes_echo: bool,
    /// Streams that carried speech, so a diarize pass runs over each. Zero
    /// when the diarize model isn't downloaded, which is not the same as the
    /// take landing no text.
    pub diarized_streams: u32,
    /// The take landed text, so its timeline and mixed WAV get written.
    pub writes_playback: bool,
    /// Hybrid takes the cross-session unify pass takes the echo out of, one
    /// at a time, before it joins their mic streams.
    pub unified_echo_takes: u32,
    /// Streams the cross-session unify pass concatenates — zero when the note
    /// has fewer than two unifiable takes.
    pub unified_streams: u32,
}

/// One take's share of a replay's steps.
#[cfg(test)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TakeShape {
    /// See [`StopShape::removes_echo`].
    pub removes_echo: bool,
    /// See [`StopShape::diarized_streams`].
    pub diarized_streams: u32,
    /// See [`StopShape::writes_playback`]. False for a take that transcribed
    /// nothing: the run moves to the next one without diarizing it.
    pub writes_playback: bool,
}

/// The shape of one deferred-transcription run.
#[cfg(test)]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ReplayShape {
    /// Each take in run order.
    pub takes: Vec<TakeShape>,
    /// See [`StopShape::unified_echo_takes`].
    pub unified_echo_takes: u32,
    pub unified_streams: u32,
}

/// Every step announcement one stop chain makes, in order.
///
/// Mirrors what `post_stop_chain_inner` and the diarize pass emit — change both
/// together. A deferred stop announces nothing: it dispatched no chunks and
/// lands on idle in a few hundred milliseconds.
#[cfg(test)]
pub fn stop_steps(shape: StopShape) -> Vec<StepReport> {
    if shape.deferred {
        return Vec::new();
    }
    let mut out = stream_reports(Step::SavingAudio, shape.retained_streams);
    out.extend(take_steps(TakeShape {
        removes_echo: shape.removes_echo,
        diarized_streams: shape.diarized_streams,
        writes_playback: shape.writes_playback,
    }));
    out.extend(unify_steps(shape.unified_echo_takes, shape.unified_streams));
    out
}

/// Every step announcement one replay makes, in order. Mirrors
/// `transcribe_takes` and the diarize pass — change both together. No
/// `SavingAudio`: a replay reads audio that is already on disk.
#[cfg(test)]
pub fn replay_steps(shape: &ReplayShape) -> Vec<StepReport> {
    let mut out = Vec::new();
    for take in &shape.takes {
        out.push(StepReport::plain(Step::Transcribing));
        out.extend(take_steps(*take));
    }
    out.extend(unify_steps(shape.unified_echo_takes, shape.unified_streams));
    out
}

/// The diarize pass over one take, which both chains run and neither varies.
#[cfg(test)]
fn take_steps(take: TakeShape) -> Vec<StepReport> {
    let mut out = Vec::new();
    if take.removes_echo {
        out.push(StepReport::plain(Step::RemovingEcho));
    }
    out.extend(stream_reports(Step::Diarizing, take.diarized_streams));
    if take.writes_playback {
        out.push(StepReport::plain(Step::WritingPlayback));
    }
    out
}

/// The unify pass, which both chains run after their takes: each hybrid
/// take's echo out, a take at a time, then each joined stream diarized.
#[cfg(test)]
fn unify_steps(echo_takes: u32, streams: u32) -> Vec<StepReport> {
    let mut out: Vec<StepReport> = (1..=echo_takes)
        .map(|k| StepReport::counted(Step::RemovingEcho, k, echo_takes))
        .collect();
    out.extend(stream_reports(Step::MatchingSpeakers, streams));
    out
}

/// What a replay reports: which step is running and its counter, the audio
/// position against the run's total, and which take of how many it is on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReplaySnapshot {
    pub step: Step,
    pub counter: Option<StepCounter>,
    pub done_ms: u64,
    pub total_ms: u64,
    pub take: u32,
    pub takes: u32,
}

/// How far a deferred transcription has got, weighted by **audio position**
/// rather than chunks: a replay's chunk count isn't known until it ends, while
/// every take's duration is known before it starts.
///
/// `done_ms` is a high-water mark clamped to the total, so the fraction can
/// never retreat — not at a mic→sys handover, and not on a chunk whose
/// transcribe finished out of order.
///
/// The step moves with the run rather than being derived from the fraction: a
/// take is fully replayed before its diarize starts, so `done_ms == total_ms`
/// cannot tell the two apart.
pub struct ReplayProgress {
    takes: Vec<TakeWork>,
    total_ms: u64,
    // 0-based take being replayed.
    take: usize,
    // Audio behind the stream being replayed.
    base_ms: u64,
    done_ms: u64,
    step: Step,
    counter: Option<StepCounter>,
}

impl ReplayProgress {
    pub fn new(takes: Vec<TakeWork>) -> Self {
        let total_ms = takes.iter().map(Self::work).sum();
        Self {
            takes,
            total_ms,
            take: 0,
            base_ms: 0,
            done_ms: 0,
            step: Step::Transcribing,
            counter: None,
        }
    }

    fn work(t: &TakeWork) -> u64 {
        t.duration_ms.saturating_mul(t.streams as u64)
    }

    /// Move to take `index` (0-based), snapping the base to everything the
    /// takes before it were worth. That makes a take boundary exact even if a
    /// stream ended without reporting.
    pub fn begin_take(&mut self, index: usize) {
        self.take = index;
        self.step = Step::Transcribing;
        self.counter = None;
        let behind: u64 = self.takes.iter().take(index).map(Self::work).sum();
        self.base_ms = self.base_ms.max(behind).min(self.total_ms);
        self.done_ms = self.done_ms.max(self.base_ms);
    }

    /// This take's audio is through the provider and the rest of its work is
    /// starting. Leaves the position alone: the fraction it reached is what the
    /// next take resumes from, so it can't retreat across the boundary.
    pub fn begin_step(&mut self, step: Step, counter: Option<StepCounter>) {
        self.step = step;
        self.counter = counter;
    }

    /// A chunk of the stream being replayed has been through the provider.
    /// `start_ms` is its position in that stream, and it can claim no more than
    /// the stream's own share of the total.
    pub fn note_chunk(&mut self, start_ms: u64) {
        let stream_ms = self.takes.get(self.take).map(|t| t.duration_ms).unwrap_or(0);
        let cap = self.base_ms.saturating_add(stream_ms).min(self.total_ms);
        let reached = self.base_ms.saturating_add(start_ms).min(cap);
        self.done_ms = self.done_ms.max(reached);
    }

    /// One retained stream has been replayed end to end.
    pub fn finish_stream(&mut self) {
        let stream_ms = self.takes.get(self.take).map(|t| t.duration_ms).unwrap_or(0);
        self.base_ms = self.base_ms.saturating_add(stream_ms).min(self.total_ms);
        self.done_ms = self.done_ms.max(self.base_ms);
    }

    pub fn snapshot(&self) -> ReplaySnapshot {
        let takes = self.takes.len() as u32;
        ReplaySnapshot {
            step: self.step,
            counter: self.counter,
            done_ms: self.done_ms,
            total_ms: self.total_ms,
            take: (self.take as u32 + 1).min(takes),
            takes,
        }
    }
}

impl Default for CaptureSink {
    fn default() -> Self {
        Self::new(SinkMode::default())
    }
}

impl CaptureSink {
    pub fn new(mode: SinkMode) -> Self {
        Self {
            mic_trail: Arc::new(Mutex::new(TranscriptTrail::default())),
            sys_trail: Arc::new(Mutex::new(TranscriptTrail::default())),
            chunk_log: Arc::new(Mutex::new(Vec::new())),
            mic_full_wav_path: Arc::new(Mutex::new(None)),
            sys_full_wav_path: Arc::new(Mutex::new(None)),
            captured_duration_ms: Arc::new(Mutex::new(0)),
            capture_timing: Arc::new(Mutex::new(None)),
            replay_progress: None,
            mode,
        }
    }

    /// Attach the run-wide progress a deferred replay reports on. Shared by
    /// every stream of every take in one run, since the fraction is over the
    /// whole run.
    pub fn with_progress(mut self, progress: Arc<Mutex<ReplayProgress>>) -> Self {
        self.replay_progress = Some(progress);
        self
    }

    /// The rolling context for one stream. Per-source because the mic and
    /// system streams are separate conversations.
    pub fn trail(&self, source: ChunkSource) -> &Arc<Mutex<TranscriptTrail>> {
        match source {
            ChunkSource::Mic => &self.mic_trail,
            ChunkSource::Sys => &self.sys_trail,
        }
    }

    /// Record how long one stream turned out to be. Kept as the max across
    /// sources: the two streams of one take run for the same wall clock, and
    /// either may be absent or shorter (a mic that joined late, a system stream
    /// that never carried anything).
    pub fn note_stream_duration(&self, duration_ms: u64) {
        let mut slot = self.captured_duration_ms.lock();
        *slot = (*slot).max(duration_ms);
    }

    /// The slot for one stream's full-recording WAV path.
    pub fn full_wav_slot(&self, source: ChunkSource) -> &Arc<Mutex<Option<PathBuf>>> {
        match source {
            ChunkSource::Mic => &self.mic_full_wav_path,
            ChunkSource::Sys => &self.sys_full_wav_path,
        }
    }

    /// Whether arriving chunks are transcribed at all.
    pub fn transcribes_on_arrival(&self) -> bool {
        !matches!(self.mode, SinkMode::Deferred)
    }

    /// Whether a finished chunk streams into `note.transcript`.
    pub fn streams_to_note(&self) -> bool {
        matches!(self.mode, SinkMode::Live)
    }

    /// The same sink re-pointed at another retained stream. Shares the chunk
    /// log and both trails, so one take's two streams accumulate into a single
    /// log for the diarize pass (which has to see both to tell an in-person
    /// meeting from a call) while each keeps its own rolling context.
    pub fn for_stream(&self, source: ChunkSource) -> Self {
        Self {
            mode: SinkMode::Replay { source },
            ..self.clone()
        }
    }

    /// The stream a chunk belongs to: what the caller knows for a replay,
    /// otherwise what the sidecar reported.
    pub fn resolve_source(&self, reported: ChunkSource) -> ChunkSource {
        match self.mode {
            SinkMode::Replay { source } => source,
            _ => reported,
        }
    }
}

/// Live in-memory state for the *currently capturing* recording — child
/// process handles, in-flight transcribe tasks, rolling context, and the
/// id/timestamp allocated for the persisted session this capture will
/// finalize into. Named `LiveCapture` (not `RecordingSession`) to avoid
/// colliding with the persisted per-note *session* concept in
/// [`crate::sessions`], which is what `sessions.json`, the carousel, and the
/// on-disk `recordings/<note_id>/<session_id>/` layout all refer to.
#[derive(Default)]
pub struct LiveCapture {
    pub note_id: Option<String>,
    pub child: Option<Child>,
    pub temp_dir: Option<PathBuf>,
    pub stop_tx: Option<mpsc::Sender<()>>,
    // Persisted-session bookkeeping. Allocated at `recording_start` and
    // snapshotted into the post-stop chain, which writes this capture's
    // assets into `recordings/<note_id>/<session_id>/` and appends a manifest
    // entry stamped `session_started_at`.
    pub session_id: Option<String>,
    pub session_started_at: Option<String>,
    // Handles for in-flight transcribe tasks. Drained on stop so the
    // transcript is fully written before we flip to Idle.
    pub inflight: Inflight,
    // Handle for the stdout reader task that spawns transcribes. Awaiting
    // it guarantees no further pushes to `inflight` are coming.
    pub reader: Option<JoinHandle<()>>,
    // This capture's chunk destination: rolling context, chunk log, full-WAV
    // paths, and what happens to each chunk as it lands. Replaced (not
    // cleared) at the start of every capture, so a straggler chunk from the
    // previous one can't push into the next one's log.
    pub sink: Arc<CaptureSink>,
    // Snapshot of the note's transcript at recording_start. Used by the
    // offline diarization step to prepend prior content to this session's
    // diarized output, so resuming a recording adds to the transcript
    // instead of clobbering it. Empty string means "fresh recording, no
    // prior content."
    pub transcript_at_start: Arc<Mutex<String>>,
    // Cloud recording-lock bookkeeping for shared (workspace) notes. `lock_id`
    // is the PocketBase `note_locks` record we hold while recording, so two
    // teammates can't record the same note at once (their transcripts would
    // clobber each other under last-write-wins sync). `lock_heartbeat` is the
    // task that keeps the lock's `expires` fresh; it MUST be aborted on stop /
    // crash or it would keep a dead recording's lock alive. Both `None` for
    // Personal notes or when the cloud is unreachable (recording proceeds
    // unlocked — a flaky network shouldn't block capture).
    pub lock_id: Option<String>,
    pub lock_heartbeat: Option<JoinHandle<()>>,
    // Where the capture slot is in its stop sequence. See [`StopState`].
    pub stop: StopState,
    // A start has claimed the slot and is still running its checks; `note_id`
    // and `child` are set only once it commits. See [`StartClaim`].
    pub starting: bool,
}

impl LiveCapture {
    /// Claim the slot for a new capture, or refuse with `busy` when a start is
    /// already claimed or a capture is genuinely running. A session left
    /// behind without a running child, or whose reader has gone, is cleared,
    /// and its child is handed back for the caller to stop.
    pub fn claim_start(&mut self, busy: ErrorText) -> Result<Option<Child>, ErrorText> {
        if let Some(msg) = self.stop_in_progress() {
            return Err(msg);
        }
        if self.starting {
            return Err(busy);
        }
        let mut stale = None;
        if self.note_id.is_some() {
            let child_dead = match self.child.as_mut() {
                Some(c) => matches!(c.try_wait(), Ok(Some(_)) | Err(_)),
                None => true,
            };
            let reader_dead = self.reader.as_ref().is_none_or(|r| r.is_finished());
            if !child_dead && !reader_dead {
                return Err(busy);
            }
            stale = self.child.take();
            self.note_id = None;
            self.temp_dir = None;
            self.reader = None;
            self.inflight = Arc::new(Mutex::new(Vec::new()));
        }
        self.starting = true;
        Ok(stale)
    }

    /// The refusal a caller trying to take the capture slot must return, or
    /// `None` when the slot is takeable. The invariant it protects: a new
    /// capture can never clear `chunk_log` before the previous stop has
    /// snapshotted it.
    pub fn stop_in_progress(&self) -> Option<ErrorText> {
        match self.stop {
            StopState::None => None,
            StopState::Draining | StopState::Finishing => Some(STOP_IN_PROGRESS),
        }
    }

    /// No capture is starting, running or stopping.
    pub fn is_idle(&self) -> bool {
        !self.starting && self.note_id.is_none() && self.stop_in_progress().is_none()
    }

    /// The take being captured: none from the moment a stop begins.
    pub fn live_take(&self) -> Option<&str> {
        let recording = self.note_id.is_some() && self.stop_in_progress().is_none();
        self.session_id.as_deref().filter(|_| recording)
    }

    /// Move the slot into its stop sequence and return the note it holds.
    /// `note_id` deliberately stays set — the tail of the transcript keeps
    /// appending live through the drain — so `Draining` is what refuses a new
    /// capture until the post-stop chain releases the slot. Both the live stop
    /// and the import completion path go through here.
    pub fn begin_stop(&mut self) -> Result<String, ErrorText> {
        if let Some(msg) = self.stop_in_progress() {
            return Err(msg);
        }
        let note_id = self.note_id.clone().ok_or(ErrorText::NotRecording)?;
        self.stop = StopState::Draining;
        Ok(note_id)
    }
}

/// A start's claim on the capture slot, taken before checks that can take
/// seconds so a second start in that gap is refused. Dropping it gives the
/// slot back, which covers every early return; [`StartClaim::commit`] hands
/// it to the capture once `note_id` and `child` are set.
pub struct StartClaim {
    slot: Arc<Mutex<LiveCapture>>,
    held: bool,
}

impl StartClaim {
    /// Claim the slot (see [`LiveCapture::claim_start`]). The returned child,
    /// if any, belongs to a stale session and must be stopped by the caller.
    pub fn take(
        slot: &Arc<Mutex<LiveCapture>>,
        busy: ErrorText,
    ) -> Result<(Self, Option<Child>), ErrorText> {
        let stale = slot.lock().claim_start(busy)?;
        Ok((Self { slot: slot.clone(), held: true }, stale))
    }

    /// Hand the slot to the capture. Takes the slot's guard because the
    /// caller is already holding it while it fills in the capture.
    pub fn commit(mut self, cap: &mut LiveCapture) {
        cap.starting = false;
        self.held = false;
    }
}

impl Drop for StartClaim {
    fn drop(&mut self) {
        if self.held {
            self.slot.lock().starting = false;
        }
    }
}

/// Where the single capture slot is in its stop sequence.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum StopState {
    /// No stop underway: the slot is either free or holding a live capture.
    #[default]
    None,
    /// Stop was pressed and the in-flight transcribes are still landing.
    /// `note_id` stays set through this window, so the tail of the transcript
    /// appends and emits exactly as it did while recording.
    Draining,
    /// The `chunk_log` snapshot has been taken and the post-stop chain owns
    /// `note.transcript` — it rewrites the whole string with speaker labels,
    /// so a late append would land on top of that.
    Finishing,
}

/// Refusal for `recording_start` / `import_audio` while a stop is in progress.
pub const STOP_IN_PROGRESS: ErrorText = ErrorText::StopInProgress;

/// Should a chunk that just finished transcribing append to the note live?
/// True while the capture runs and through the stop drain; false once the
/// post-stop chain has snapshotted `chunk_log`, and false for a chunk whose
/// note is no longer the one in the slot (the user started a new capture).
pub fn appends_live(active_note: Option<&str>, stop: StopState, note_id: &str) -> bool {
    active_note == Some(note_id) && stop != StopState::Finishing
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub note_id: Option<String>,
    pub phase: Phase,
    // Drain progress, present only during `Stopping` (#182): how many
    // transcribes were in flight when stop was pressed, and how many of those
    // have landed. Additive and skipped when absent, so every listener that
    // only reads `{noteId, phase}` keeps working.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<u32>,
    // This capture ran with "Transcribe manually" on (#146), so its stop has
    // no chunks to drain and no text to diarize and lands on Idle in a few
    // hundred milliseconds. Marked on `Stopping` and `Diarizing` so the
    // recording bar can stand aside rather than flash a bar that means
    // nothing. The phases still emit: the Idle is what makes the pending take
    // visible, since the note view re-reads its sessions on every transition.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deferred: Option<bool>,
    // Which named step of the post-stop chain is running, and its discrete
    // position when the step has units to count. Rides along on `Diarizing`,
    // the phase the whole chain reports inside. Additive and absent everywhere
    // else, a step-less `Diarizing` included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<Step>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
}

impl RecordingStatus {
    /// A phase with nothing attached — every emit but a stop's.
    pub fn plain(note_id: Option<&str>, phase: Phase) -> Self {
        Self {
            note_id: note_id.map(|s| s.to_string()),
            phase,
            pending: None,
            done: None,
            deferred: None,
            step: None,
            index: None,
            count: None,
        }
    }

    /// One named step of the post-stop chain, on the `Diarizing` phase the
    /// chain already reports inside.
    pub fn chain_step(note_id: &str, step: Step, counter: Option<StepCounter>) -> Self {
        Self {
            step: Some(step),
            index: counter.map(|c| c.index),
            count: counter.map(|c| c.count),
            ..Self::plain(Some(note_id), Phase::Diarizing)
        }
    }

    /// `Stopping` with the drain's progress on it (#182).
    pub fn stopping_progress(note_id: &str, pending: u32, done: u32) -> Self {
        Self {
            pending: Some(pending),
            done: Some(done),
            ..Self::plain(Some(note_id), Phase::Stopping)
        }
    }

    /// A stop phase of a capture that never transcribed as it ran (#146).
    /// Carries no drain counts: nothing was dispatched, so there is nothing
    /// pending to count.
    pub fn deferred_phase(note_id: &str, phase: Phase) -> Self {
        Self {
            deferred: Some(true),
            ..Self::plain(Some(note_id), phase)
        }
    }
}

/// Wall-clock cost of every step of one stop chain, in milliseconds (#182).
/// Filled as the chain runs and merged into the take's diarize diagnostics
/// JSON at the end, so a slow stop can be attributed to a step instead of
/// guessed at. `diarize_mic_ms` / `diarize_sys_ms` are per sidecar invocation
/// and absent when that stream wasn't diarized, as the echo rows are when no
/// take had a system stream beside its mic; `diagnostics_path` is the file the
/// timings are merged into, not a duration.
#[derive(Clone, Default, Serialize)]
pub struct StopTimings {
    pub sidecar_shutdown_ms: u64,
    pub reader_wait_ms: u64,
    pub drain_ms: u64,
    pub drain_pending_chunks: u32,
    pub keep_audio_ms: u64,
    pub detect_language_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diarize_mic_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diarize_sys_ms: Option<u64>,
    /// The take's echo pass, which runs before either stream is diarized.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub echo_ms: Option<u64>,
    pub playback_assets_ms: u64,
    pub finalize_session_ms: u64,
    pub unify_ms: u64,
    /// The echo pass over every hybrid take inside `unify_ms`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unify_echo_ms: Option<u64>,
    pub temp_cleanup_ms: u64,
    pub total_ms: u64,
    #[serde(skip)]
    pub diagnostics_path: Option<PathBuf>,
}

/// A timing for a summary line, `-` for a step that didn't run.
fn or_dash(ms: Option<u64>) -> String {
    ms.map(|v| v.to_string()).unwrap_or_else(|| "-".into())
}

impl StopTimings {
    /// One-line stderr summary of the chain, printed on every stop.
    pub fn summary(&self) -> String {
        format!(
            "stop timings: total={}ms sidecar={} reader={} drain={} ({} pending) keep_audio={} detect_lang={} echo={} diarize_mic={} diarize_sys={} playback={} finalize={} unify={} unify_echo={} cleanup={}",
            self.total_ms,
            self.sidecar_shutdown_ms,
            self.reader_wait_ms,
            self.drain_ms,
            self.drain_pending_chunks,
            self.keep_audio_ms,
            self.detect_language_ms,
            or_dash(self.echo_ms),
            or_dash(self.diarize_mic_ms),
            or_dash(self.diarize_sys_ms),
            self.playback_assets_ms,
            self.finalize_session_ms,
            self.unify_ms,
            or_dash(self.unify_echo_ms),
            self.temp_cleanup_ms,
        )
    }
}

/// What one take of a replay cost, split at the seam the user sees: the audio
/// through the provider, then the diarize that writes the timeline, rebuilds the
/// transcript and writes the playback assets. `audio_ms` and `streams` are the
/// take's own shape, so cost per minute of audio is derivable.
#[derive(Clone, Serialize)]
pub struct ReplayTakeTimings {
    /// The take's 1-based position in the note, as every other surface names it.
    pub index: u32,
    pub streams: u32,
    pub audio_ms: u64,
    pub transcribe_ms: u64,
    pub diarize_ms: u64,
    /// The echo pass, inside `diarize_ms`. Absent without a system stream.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub echo_ms: Option<u64>,
    /// The mixed `playback.wav` write, inside `diarize_ms`.
    pub playback_ms: u64,
}

/// Wall-clock cost of one deferred-transcription run, per take.
#[derive(Clone, Default, Serialize)]
pub struct ReplayTimings {
    pub takes: Vec<ReplayTakeTimings>,
    /// The cross-session unify pass over the whole run — a second full
    /// diarize, and the one step here that isn't per take.
    pub unify_ms: u64,
    /// The echo pass over every hybrid take inside `unify_ms`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unify_echo_ms: Option<u64>,
    pub total_ms: u64,
}

impl ReplayTimings {
    /// One-line stderr summary of the run, printed once however it ends.
    pub fn summary(&self) -> String {
        let takes: Vec<String> = self
            .takes
            .iter()
            .map(|t| {
                format!(
                    "[{}: streams={} audio={} transcribe={} diarize={} echo={} playback={}]",
                    t.index,
                    t.streams,
                    t.audio_ms,
                    t.transcribe_ms,
                    t.diarize_ms,
                    or_dash(t.echo_ms),
                    t.playback_ms
                )
            })
            .collect();
        format!(
            "replay timings: total={}ms unify={} unify_echo={} takes={} {}",
            self.total_ms,
            self.unify_ms,
            or_dash(self.unify_echo_ms),
            self.takes.len(),
            takes.join(" ")
        )
    }
}

/// Put a `timings` object into the take's diagnostics JSON, keeping every
/// field already there. `existing` is the parsed file, or `None` when the
/// chain wrote no diagnostics (no diarize model, no chunks) — in which case
/// the timings stand alone in a fresh object.
pub fn merge_timings(
    existing: Option<serde_json::Value>,
    timings: &impl Serialize,
) -> serde_json::Value {
    let mut root = match existing {
        Some(serde_json::Value::Object(map)) => serde_json::Value::Object(map),
        _ => serde_json::json!({ "created_at": chrono::Utc::now().timestamp_millis() }),
    };
    if let Some(map) = root.as_object_mut() {
        map.insert(
            "timings".to_string(),
            serde_json::to_value(timings).unwrap_or(serde_json::Value::Null),
        );
    }
    root
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Idle,
    Starting,
    Recording,
    Paused,
    Stopping,
    Diarizing,
    // A file import is replaying through the transcribe pipeline. Occupies the
    // same single capture slot as a live recording (Record and Import are
    // mutually exclusive), but the sidecar runs a one-shot `--import` replay
    // instead of live mic/system capture. Streams the transcript in exactly
    // like recording; on completion it flows into the same Diarizing → Idle
    // post-stop chain.
    Importing,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptPayload {
    pub note_id: String,
    pub text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryPayload {
    pub note_id: String,
    pub summary: String,
}

/// Per-note summary lifecycle. Lives on its own channel
/// (`summary_status`) so summarising note B doesn't clobber the
/// `recording_status` slot while note A is recording — that was the
/// failure mode pre-v0.19.3 when summary used the same channel and
/// emitted `note_id: None, phase: Idle` on completion, blanking the
/// real recording state.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryStatusPayload {
    pub note_id: String,
    pub active: bool,
}

/// Per-note title lifecycle (#90), on its own channel (`title_status`) for the
/// same reason the summary one has its own: titling note B must not touch the
/// state of note A. Brackets the model call only — an ineligible note never
/// emits, because no call is made for it.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TitleStatusPayload {
    pub note_id: String,
    pub active: bool,
}

/// Per-note deferred-transcription lifecycle (#146), on its own channel for
/// the same reason `summary_status` has one: a replay on note A must not touch
/// note B's state, and — unlike a live capture — it must not reach
/// `recording_status` at all, since a recording may be running on another note
/// the whole time.
///
/// Progress rides the same event: which [`Step`] of the take's work is running
/// and its discrete position, the audio position (`done_ms` / `total_ms`) and
/// which take of how many, so the label and the fraction stay separable and the
/// client does one division. All of them are absent on the brackets and on a run
/// with nothing to report.
///
/// The position stays on a step past `Transcribing` — it is where the next take
/// resumes — so the step, not a missing measure, is what makes the bar
/// indeterminate.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeStatusPayload {
    pub note_id: String,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<Step>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub take: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub takes: Option<u32>,
}

impl TranscribeStatusPayload {
    /// The bracket around a run: active or not, nothing measured.
    pub fn bracket(note_id: &str, active: bool) -> Self {
        Self {
            note_id: note_id.to_string(),
            active,
            step: None,
            index: None,
            count: None,
            done_ms: None,
            total_ms: None,
            take: None,
            takes: None,
        }
    }

    pub fn progress(note_id: &str, s: ReplaySnapshot) -> Self {
        Self {
            note_id: note_id.to_string(),
            active: true,
            step: Some(s.step),
            index: s.counter.map(|c| c.index),
            count: s.counter.map(|c| c.count),
            done_ms: Some(s.done_ms),
            total_ms: Some(s.total_ms),
            take: Some(s.take),
            takes: Some(s.takes),
        }
    }
}

/// Per-note (re)diarize lifecycle (#187), on its own channel because
/// `recording_status` describes the live capture and nothing else. Re-diarize
/// and the cross-session unify pass are user actions on an *arbitrary* note, so
/// a recording may be running on another note throughout — an `Idle` from here
/// would blank that recording's bar, timer, stop button and tray.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiarizeStatusPayload {
    pub note_id: String,
    pub active: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamDeltaPayload {
    pub note_id: String,
    pub delta: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub note_id: Option<String>,
    pub message: String,
    /// The fix is in Settings, so the toast offers a way there.
    pub settings: bool,
    /// Something the user should know about rather than a failure.
    pub notice: bool,
}

impl ErrorPayload {
    /// A command's error text passed in loses its Settings mark to `settings`.
    pub fn new(note_id: Option<String>, message: String) -> Self {
        let (text, settings) = crate::interface_language::errors::unmark(&message);
        ErrorPayload { note_id, message: text.to_string(), settings, notice: false }
    }

    /// An error built from a typed one: `settings` says whether its fix is there.
    pub fn failure(note_id: Option<String>, message: String, settings: bool) -> Self {
        let mut payload = Self::new(note_id, message);
        payload.settings |= settings;
        payload
    }
}

/// What the capture sidecar measured about its own two streams' timing, sent
/// once as `capture_timing` just before `stopped`.
///
/// The playback mix, the timeline and every cross-stream comparison line the
/// two WAVs up by index. From version 2 the sidecar places both on one epoch by
/// these stamps, so an echo delay measured off the audio is the output and
/// acoustic path alone; for an older take they measure how far apart the WAVs
/// were.
///
/// Diagnostics only: nothing downstream reads it. It carries timestamps,
/// counts and the HAL's latency figures — no audio, and no device names
/// (#174) — so it is safe to write to disk. Every host time is relative to one
/// instant the sidecar took before starting either stream.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
pub struct CaptureTiming {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub gap_threshold_ms: f64,
    #[serde(default)]
    pub streams: Vec<StreamTiming>,
    #[serde(default)]
    pub devices: CaptureDevices,
}

/// One stream's delivery over a take.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
pub struct StreamTiming {
    #[serde(default)]
    pub source: ChunkSource,
    /// 16 kHz frames the stream put into its full WAV — the length that file
    /// should have on disk.
    #[serde(default)]
    pub frames_written: u64,
    #[serde(default)]
    pub intervals: Vec<DeliveryInterval>,
}

/// One stretch of continuous delivery: from start, resume or (mic only) a
/// device change, to the pause, stop or re-tap that ended it. The `*_ms`
/// stamps are host times; `media_ms` is how much audio the stream delivered.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
#[serde(default)]
pub struct DeliveryInterval {
    pub opened_by: String,
    /// Where the interval's first frame landed in the full WAV.
    pub start_frame: u64,
    /// The first frame's own timestamp — or its arrival, when
    /// `stamp_from_arrival`.
    pub first_stamp_ms: f64,
    pub first_arrival_ms: f64,
    pub stamp_from_arrival: bool,
    pub last_end_stamp_ms: f64,
    pub last_arrival_ms: f64,
    pub media_ms: f64,
    pub in_rate: f64,
    pub out_frames: u64,
    pub buffers: u64,
    /// Buffers that started later than the previous one ended, by more than
    /// the event's `gap_threshold_ms` — audio the stream never delivered.
    pub gaps: u64,
    pub gap_ms: f64,
    pub max_gap_ms: f64,
    /// Buffers that started earlier than the previous one ended.
    pub overlaps: u64,
    pub overlap_ms: f64,
    /// Largest discontinuity that stayed under the threshold.
    pub max_jitter_ms: f64,
    /// Where the first gaps and overlaps fell, as `(frame, ms)`: the WAV
    /// frame the buffer after one landed at, and its size — positive a gap,
    /// negative an overlap. The sidecar keeps at most 64 per interval; the
    /// counts above stay exact past that.
    pub jumps: Vec<(u64, f64)>,
}

impl DeliveryInterval {
    /// This interval's clock drift against the host clock, in parts per
    /// million: the time its timestamps span, less the audio delivered and the
    /// gaps already counted, per unit of audio. `None` when that would mean
    /// nothing — arrival-stamped, or too short for a few ppm to be visible.
    pub fn drift_ppm(&self) -> Option<f64> {
        if self.stamp_from_arrival || self.media_ms < 10_000.0 {
            return None;
        }
        let span = self.last_end_stamp_ms - self.first_stamp_ms;
        let unexplained = span - self.media_ms - self.gap_ms + self.overlap_ms;
        Some(unexplained / self.media_ms * 1e6)
    }
}

#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
pub struct CaptureDevices {
    /// The device the mic tap was last installed on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<DeviceTiming>,
    /// The default output at stop.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<DeviceTiming>,
}

/// One device's latency and clocking, as the HAL reports it.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
#[serde(default)]
pub struct DeviceTiming {
    /// The HAL transport's four-char code: `bltn`, `blue`, `usb `…
    pub transport: Option<String>,
    pub nominal_rate: Option<f64>,
    pub latency_frames: Option<u64>,
    pub safety_offset_frames: Option<u64>,
    pub buffer_frames: Option<u64>,
    pub stream_latency_frames: Option<u64>,
    /// Devices in one clock domain share a sample clock and can't drift.
    pub clock_domain: Option<u64>,
}

impl DeviceTiming {
    /// The HAL's own account of this device's path, in ms at its nominal
    /// rate: device latency, safety offset and stream latency, plus one IO
    /// buffer for an output, which is written a buffer ahead of playing.
    pub fn latency_ms(&self, output: bool) -> Option<f64> {
        let rate = self.nominal_rate.filter(|r| *r > 0.0)?;
        let mut frames = self.latency_frames.unwrap_or(0)
            + self.safety_offset_frames.unwrap_or(0)
            + self.stream_latency_frames.unwrap_or(0);
        if output {
            frames += self.buffer_frames.unwrap_or(0);
        }
        Some(frames as f64 / rate * 1000.0)
    }

    /// The transport in words, for a log line.
    pub fn transport_label(&self) -> &str {
        match self.transport.as_deref() {
            Some("bltn") => "built-in",
            Some("blue") => "bluetooth",
            Some("blea") => "bluetooth-le",
            Some("usb ") => "usb",
            Some("grup") => "aggregate",
            Some("virt") => "virtual",
            Some("hdmi") => "hdmi",
            Some("dprt") => "displayport",
            Some("airp") => "airplay",
            Some("thun") => "thunderbolt",
            Some("pci ") => "pci",
            Some(other) => other,
            None => "unknown",
        }
    }
}

impl StreamTiming {
    /// How much audio this stream's full WAV holds, in ms.
    pub fn written_ms(&self) -> f64 {
        self.frames_written as f64 / 16.0
    }

    pub fn gap_count(&self) -> u64 {
        self.intervals.iter().map(|i| i.gaps).sum()
    }

    pub fn gap_ms(&self) -> f64 {
        self.intervals.iter().map(|i| i.gap_ms).sum()
    }
}

impl CaptureTiming {
    pub fn stream(&self, source: ChunkSource) -> Option<&StreamTiming> {
        self.streams.iter().find(|s| s.source == source)
    }

    /// How much later frame 0 of the sys WAV is than frame 0 of the mic WAV,
    /// in ms. Positive means sys's content sits this much *early* against the
    /// mic in anything that lines the streams up by index. About 0 from
    /// capture timing version 2.
    pub fn start_offset_ms(&self) -> Option<f64> {
        let wav_start = |i: &DeliveryInterval| i.first_stamp_ms - i.start_frame as f64 / 16.0;
        let mic = self.stream(ChunkSource::Mic)?.intervals.first()?;
        let sys = self.stream(ChunkSource::Sys)?.intervals.first()?;
        Some(wav_start(sys) - wav_start(mic))
    }

    /// The same misalignment at the last instant both streams were delivering:
    /// that instant's position in the mic WAV less its position in the sys WAV.
    /// It differs from [`Self::start_offset_ms`] by whatever the take
    /// accumulated — delivery gaps, pause and resume edges, device changes,
    /// clock drift.
    pub fn end_offset_ms(&self) -> Option<f64> {
        let mic = self.stream(ChunkSource::Mic)?;
        let sys = self.stream(ChunkSource::Sys)?;
        let mic_end = mic.intervals.last()?.last_end_stamp_ms;
        let sys_end = sys.intervals.last()?.last_end_stamp_ms;
        let both = mic_end.min(sys_end);
        let mic_pos = mic.written_ms() - (mic_end - both);
        let sys_pos = sys.written_ms() - (sys_end - both);
        Some(mic_pos - sys_pos)
    }

    /// The figures a reader of the diagnostics file wants first, derived once
    /// so they needn't be recomputed from the raw intervals by hand.
    pub fn alignment(&self) -> CaptureAlignment {
        let stream = |source: ChunkSource| {
            self.stream(source).map(|s| StreamAlignment {
                source,
                written_ms: s.written_ms(),
                intervals: s.intervals.len() as u32,
                gaps: s.gap_count(),
                gap_ms: s.gap_ms(),
                drift_ppm: s.intervals.iter().map(DeliveryInterval::drift_ppm).collect(),
            })
        };
        CaptureAlignment {
            start_offset_ms: self.start_offset_ms(),
            end_offset_ms: self.end_offset_ms(),
            streams: [ChunkSource::Mic, ChunkSource::Sys]
                .into_iter()
                .filter_map(stream)
                .collect(),
            input_latency_ms: self.devices.input.as_ref().and_then(|d| d.latency_ms(false)),
            output_latency_ms: self.devices.output.as_ref().and_then(|d| d.latency_ms(true)),
        }
    }

    /// One-line stderr summary, printed when the event arrives.
    pub fn summary(&self) -> String {
        let ms = |v: Option<f64>| v.map(|v| format!("{v:+.1}ms")).unwrap_or_else(|| "-".into());
        let stream = |source: ChunkSource| match self.stream(source) {
            Some(s) => format!(
                "{} {:.1}s in {} interval(s), {} gap(s) {:.1}ms",
                source.as_str(),
                s.written_ms() / 1000.0,
                s.intervals.len(),
                s.gap_count(),
                s.gap_ms(),
            ),
            None => format!("{} absent", source.as_str()),
        };
        let device = |d: Option<&DeviceTiming>, output: bool| match d {
            Some(d) => format!(
                "{} {}",
                d.transport_label(),
                d.latency_ms(output)
                    .map(|v| format!("{v:.1}ms"))
                    .unwrap_or_else(|| "?".into())
            ),
            None => "-".into(),
        };
        format!(
            "capture timing: sys starts {} after mic, {} by the end | {} | {} | in {} out {}",
            ms(self.start_offset_ms()),
            ms(self.end_offset_ms()),
            stream(ChunkSource::Mic),
            stream(ChunkSource::Sys),
            device(self.devices.input.as_ref(), false),
            device(self.devices.output.as_ref(), true),
        )
    }
}

/// [`CaptureTiming`]'s headline figures, as written beside it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CaptureAlignment {
    pub start_offset_ms: Option<f64>,
    pub end_offset_ms: Option<f64>,
    pub streams: Vec<StreamAlignment>,
    pub input_latency_ms: Option<f64>,
    pub output_latency_ms: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StreamAlignment {
    pub source: ChunkSource,
    pub written_ms: f64,
    pub intervals: u32,
    pub gaps: u64,
    pub gap_ms: f64,
    /// Per interval, in order; `None` where [`DeliveryInterval::drift_ppm`]
    /// declines to say.
    pub drift_ppm: Vec<Option<f64>>,
}

#[derive(serde::Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum SidecarEvent {
    Chunk {
        // Which audio stream produced this chunk. Older sidecars (pre-v0.8.0)
        // didn't emit a source — `Default` for `ChunkSource` is `Mic`, which
        // matches the legacy "single-mixed-stream" semantics where everything
        // ended up labeled as mic.
        #[serde(default)]
        source: ChunkSource,
        path: String,
        // Time (in milliseconds) at which this chunk's audio starts relative
        // to the first frame of its source stream's full WAV. Defaults to 0
        // for older sidecar builds that didn't emit this.
        #[serde(default)]
        start_ms: u64,
    },
    FullRecording {
        // See `Chunk.source`. The two streams produce two `full_recording`
        // events, one each for `mic` and `sys`. Either may be absent if its
        // source never wrote any frames (e.g. screen permission denied).
        #[serde(default)]
        source: ChunkSource,
        path: String,
        duration_ms: u64,
    },
    /// `message` is English, for the log. `code` names the error for the
    /// interface language; an older sidecar sends none.
    Error {
        message: String,
        #[serde(default)]
        code: Option<crate::interface_language::errors::SidecarCode>,
        #[serde(default)]
        detail: Option<String>,
        #[serde(default)]
        file: Option<String>,
    },
    Stopped,
    Paused,
    Resumed,
    /// The Mac is going to sleep. Rust pauses, so the phase has one owner.
    Sleep,
    Heartbeat {
        mic_frames: u64,
        sys_frames: u64,
        chunks: u64,
        mic_peak: f32,
        sys_peak: f32,
        // Display name of the audio input device the mic tap is actually on
        // (#174). `None` from a sidecar too old to report it, or when
        // CoreAudio can't name the device — the no-audio warning falls back
        // to its device-less copy rather than inventing a name.
        //
        // Deliberately not persisted anywhere: device names are user-authored
        // and routinely contain a real person's name ("Michael's AirPods").
        // This rides a transient event to a transient warning and stops there
        // — it must not reach a diagnostics dump or anything synced.
        #[serde(default)]
        input_device: Option<String>,
    },
    // Non-fatal notice from the sidecar — e.g. it recovered mic capture after
    // an audio device change mid-recording. Surfaced to the user as a transient
    // toast (see the reader loop in commands/capture.rs).
    Diagnostic {
        message: String,
        // Device the sidecar resumed on, sent separately so `message` stays
        // free of it: this arm logs `message` to stderr, and a device name is
        // display-only (#174). The user-facing sentence is composed in the
        // reader loop from the two parts.
        #[serde(default)]
        input_device: Option<String>,
    },
    // How the capture's two streams lined up on the host clock (see
    // `CaptureTiming`). Sent once, just before `Stopped`; diagnostics only.
    CaptureTiming(CaptureTiming),
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticPayload {
    pub note_id: String,
    pub mic_frames: u64,
    pub sys_frames: u64,
    pub chunks: u64,
    pub mic_peak: f32,
    pub sys_peak: f32,
    // See `SidecarEvent::Heartbeat::input_device` — display only, never
    // persisted (#174).
    pub input_device: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_chunk() -> ChunkRecord {
        ChunkRecord {
            source: ChunkSource::Mic,
            start_ms: 0,
            text: "hello".into(),
            words: Vec::new(),
            detected_language: None,
        }
    }

    #[test]
    fn a_chunk_landing_during_the_drain_still_appends() {
        // #182: the tail of the transcript arrives as it decodes. Stop-pressed
        // keeps `note_id` set precisely so this stays true through the drain.
        assert!(appends_live(Some("n1"), StopState::Draining, "n1"));
        assert!(appends_live(Some("n1"), StopState::None, "n1"));
    }

    #[test]
    fn a_chunk_landing_after_the_snapshot_does_not_append() {
        // From the snapshot on, the post-stop chain rewrites the whole
        // transcript with speaker labels — a late append would land on top.
        assert!(!appends_live(None, StopState::Finishing, "n1"));
        // Even with the id somehow still set, `Finishing` is the answer.
        assert!(!appends_live(Some("n1"), StopState::Finishing, "n1"));
        // A different capture holds the slot: not this note's business.
        assert!(!appends_live(Some("n2"), StopState::None, "n1"));
        assert!(!appends_live(None, StopState::None, "n1"));
    }

    #[test]
    fn only_a_stop_in_progress_refuses_a_new_capture() {
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        assert_eq!(cap.stop_in_progress(), None, "a live slot is takeable");
        cap.stop = StopState::Draining;
        assert_eq!(cap.stop_in_progress(), Some(STOP_IN_PROGRESS));
        cap.stop = StopState::Finishing;
        assert_eq!(cap.stop_in_progress(), Some(STOP_IN_PROGRESS));
        cap.stop = StopState::None;
        assert_eq!(cap.stop_in_progress(), None);
    }

    #[test]
    fn a_refused_caller_never_reaches_the_chunk_log() {
        // The invariant #182 protects: a new capture can never clear
        // `chunk_log` before the previous stop has snapshotted it. Both
        // `recording_start` and `import_audio` ask *first* and return before
        // they reset anything, which this stands in for.
        let take_the_slot = |cap: &mut LiveCapture| -> Result<(), ErrorText> {
            if let Some(msg) = cap.stop_in_progress() {
                return Err(msg);
            }
            cap.sink = Arc::new(CaptureSink::new(SinkMode::Live));
            Ok(())
        };
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        cap.sink.chunk_log.lock().push(a_chunk());
        for stop in [StopState::Draining, StopState::Finishing] {
            cap.stop = stop;
            assert_eq!(take_the_slot(&mut cap), Err(STOP_IN_PROGRESS), "{stop:?} must refuse");
            assert_eq!(cap.sink.chunk_log.lock().len(), 1, "{stop:?} lost the log");
        }
        // And the stand-in really does clear it once allowed to run, so the
        // survival above is the refusal's doing.
        cap.stop = StopState::None;
        assert_eq!(take_the_slot(&mut cap), Ok(()));
        assert!(cap.sink.chunk_log.lock().is_empty());
    }

    #[test]
    fn an_import_drain_holds_the_slot_like_a_live_stop_does() {
        // `finish_import` drains too, and its child and reader are already
        // finished — so without the same lifecycle `recording_start`'s
        // self-heal reads a zombie and takes over mid-drain.
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        assert_eq!(cap.begin_stop(), Ok("n1".to_string()));
        assert_eq!(cap.stop, StopState::Draining);
        assert_eq!(cap.note_id.as_deref(), Some("n1"), "the tail still appends");
        assert_eq!(cap.stop_in_progress(), Some(STOP_IN_PROGRESS));
        assert_eq!(cap.begin_stop(), Err(STOP_IN_PROGRESS), "no second stop");
    }

    const BUSY: ErrorText = ErrorText::AlreadyRecording;

    fn a_sleeping_child() -> Child {
        tokio::process::Command::new("sleep")
            .arg("30")
            .kill_on_drop(true)
            .spawn()
            .expect("spawn sleep")
    }

    #[test]
    fn a_claimed_start_refuses_a_second_one() {
        let mut cap = LiveCapture::default();
        assert!(matches!(cap.claim_start(BUSY), Ok(None)));
        assert!(matches!(cap.claim_start(BUSY), Err(BUSY)));
        assert!(cap.starting, "the refusal leaves the first claim in place");
    }

    #[test]
    fn a_stop_in_progress_refuses_a_claim() {
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        cap.stop = StopState::Draining;
        assert!(matches!(cap.claim_start(BUSY), Err(STOP_IN_PROGRESS)));
        assert!(!cap.starting);
        assert_eq!(cap.note_id.as_deref(), Some("n1"));
    }

    #[test]
    fn a_session_with_no_child_is_stale_and_cleared() {
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        cap.temp_dir = Some(PathBuf::from("/tmp/x"));
        assert!(matches!(cap.claim_start(BUSY), Ok(None)));
        assert!(cap.starting);
        assert_eq!(cap.note_id, None);
        assert_eq!(cap.temp_dir, None);
    }

    #[tokio::test]
    async fn a_live_child_with_a_live_reader_refuses_a_claim() {
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        cap.child = Some(a_sleeping_child());
        cap.reader = Some(tokio::spawn(std::future::pending::<()>()));
        assert!(matches!(cap.claim_start(BUSY), Err(BUSY)));
        assert!(!cap.starting);
        assert!(cap.child.is_some(), "a genuine capture keeps its sidecar");
        cap.reader.take().unwrap().abort();
    }

    #[tokio::test]
    async fn a_live_child_whose_reader_is_gone_is_handed_back_to_kill() {
        let mut cap = LiveCapture { note_id: Some("n1".to_string()), ..Default::default() };
        cap.child = Some(a_sleeping_child());
        let stale = cap.claim_start(BUSY).expect("an orphan is taken over");
        assert!(stale.is_some(), "the caller must stop the orphaned sidecar");
        assert!(cap.child.is_none());
        assert!(cap.starting);
    }

    #[test]
    fn dropping_a_claim_frees_the_slot() {
        let slot = Arc::new(Mutex::new(LiveCapture::default()));
        let (claim, _) = StartClaim::take(&slot, BUSY).unwrap();
        assert!(matches!(StartClaim::take(&slot, BUSY), Err(BUSY)));
        drop(claim);
        assert!(!slot.lock().starting);
        assert!(StartClaim::take(&slot, BUSY).is_ok());
    }

    #[test]
    fn a_committed_claim_hands_the_slot_to_the_capture() {
        let slot = Arc::new(Mutex::new(LiveCapture::default()));
        let (claim, _) = StartClaim::take(&slot, BUSY).unwrap();
        {
            let mut s = slot.lock();
            s.note_id = Some("n1".to_string());
            claim.commit(&mut s);
            assert!(!s.starting);
        }
        assert_eq!(slot.lock().note_id.as_deref(), Some("n1"));
    }

    #[test]
    fn an_empty_slot_has_no_stop_to_begin() {
        let mut cap = LiveCapture::default();
        assert_eq!(cap.begin_stop(), Err(ErrorText::NotRecording));
        assert_eq!(cap.stop, StopState::None);
    }

    #[test]
    fn stopping_carries_its_progress_and_no_other_phase_does() {
        let json = serde_json::to_string(&RecordingStatus::stopping_progress("n1", 3, 1)).unwrap();
        assert_eq!(json, r#"{"noteId":"n1","phase":"stopping","pending":3,"done":1}"#);

        // Every other emit goes through `emit_status`, which passes None for
        // both — the fields must vanish, so a listener reading `{noteId,
        // phase}` gets a payload with nothing else in it.
        assert_eq!(
            serde_json::to_string(&RecordingStatus::plain(None, Phase::Idle)).unwrap(),
            r#"{"noteId":null,"phase":"idle"}"#
        );
    }

    #[test]
    fn a_deferred_stop_is_marked_and_counts_nothing() {
        // #146: a capture that never transcribed as it ran has no chunks to
        // drain, so the drain's denominator must not be on the payload at all
        // — a bar drawn from it would appear and vanish in ~300ms.
        assert_eq!(
            serde_json::to_string(&RecordingStatus::deferred_phase("n1", Phase::Stopping)).unwrap(),
            r#"{"noteId":"n1","phase":"stopping","deferred":true}"#
        );
        assert_eq!(
            serde_json::to_string(&RecordingStatus::deferred_phase("n1", Phase::Diarizing))
                .unwrap(),
            r#"{"noteId":"n1","phase":"diarizing","deferred":true}"#
        );
        // And absent for a live one, whose full-bar zero-pending case is real.
        assert_eq!(
            serde_json::to_string(&RecordingStatus::stopping_progress("n1", 0, 0)).unwrap(),
            r#"{"noteId":"n1","phase":"stopping","pending":0,"done":0}"#
        );
    }

    #[test]
    fn a_transcribe_bracket_serializes_as_it_did_before_progress_existed() {
        assert_eq!(
            serde_json::to_string(&TranscribeStatusPayload::bracket("n1", true)).unwrap(),
            r#"{"noteId":"n1","active":true}"#
        );
        assert_eq!(
            serde_json::to_string(&TranscribeStatusPayload::bracket("n1", false)).unwrap(),
            r#"{"noteId":"n1","active":false}"#
        );
    }

    #[test]
    fn a_transcribe_progress_event_carries_its_step_position_and_take_counter() {
        // Pinned whole, field by field: this is the only place the TS mirror in
        // `ipc.ts` can be checked against what serde actually emits.
        let snapshot = ReplaySnapshot {
            step: Step::Transcribing,
            counter: None,
            done_ms: 45_000,
            total_ms: 180_000,
            take: 2,
            takes: 3,
        };
        assert_eq!(
            serde_json::to_string(&TranscribeStatusPayload::progress("n1", snapshot)).unwrap(),
            r#"{"noteId":"n1","active":true,"step":"transcribing","doneMs":45000,"totalMs":180000,"take":2,"takes":3}"#
        );
        // Every later step keeps the position — it is where the next take
        // resumes — so the step, not a missing measure, is what makes the bar
        // indeterminate.
        assert_eq!(
            serde_json::to_string(&TranscribeStatusPayload::progress(
                "n1",
                ReplaySnapshot {
                    step: Step::Diarizing,
                    counter: StepCounter::new(1, 2),
                    ..snapshot
                }
            ))
            .unwrap(),
            r#"{"noteId":"n1","active":true,"step":"diarizing","index":1,"count":2,"doneMs":45000,"totalMs":180000,"take":2,"takes":3}"#
        );
        // A step with one unit carries no counter at all.
        assert_eq!(
            serde_json::to_string(&TranscribeStatusPayload::progress(
                "n1",
                ReplaySnapshot {
                    step: Step::MatchingSpeakers,
                    counter: StepCounter::new(1, 1),
                    ..snapshot
                }
            ))
            .unwrap(),
            r#"{"noteId":"n1","active":true,"step":"matching_speakers","doneMs":45000,"totalMs":180000,"take":2,"takes":3}"#
        );
    }

    #[test]
    fn a_named_step_rides_the_diarizing_phase_and_nothing_else_changes() {
        // Additive: a listener reading `{noteId, phase}` sees the payload it
        // always did, and the counter is absent when the step has one unit.
        assert_eq!(
            serde_json::to_string(&RecordingStatus::chain_step(
                "n1",
                Step::SavingAudio,
                StepCounter::new(2, 2)
            ))
            .unwrap(),
            r#"{"noteId":"n1","phase":"diarizing","step":"saving_audio","index":2,"count":2}"#
        );
        assert_eq!(
            serde_json::to_string(&RecordingStatus::chain_step(
                "n1",
                Step::WritingPlayback,
                None
            ))
            .unwrap(),
            r#"{"noteId":"n1","phase":"diarizing","step":"writing_playback"}"#
        );
        assert_eq!(
            serde_json::to_string(&RecordingStatus::chain_step(
                "n1",
                Step::MatchingSpeakers,
                StepCounter::new(1, 1)
            ))
            .unwrap(),
            r#"{"noteId":"n1","phase":"diarizing","step":"matching_speakers"}"#
        );
    }

    #[test]
    fn a_counter_never_reads_past_its_own_total() {
        assert_eq!(StepCounter::new(1, 2), Some(StepCounter { index: 1, count: 2 }));
        // Nothing to count below two units: "1 of 1" is a number about nothing.
        assert_eq!(StepCounter::new(1, 1), None);
        assert_eq!(StepCounter::new(1, 0), None);
        // Clamped both ways, so a miscount can't render "3 of 2" or "0 of 2".
        assert_eq!(StepCounter::new(9, 2), Some(StepCounter { index: 2, count: 2 }));
        assert_eq!(StepCounter::new(0, 2), Some(StepCounter { index: 1, count: 2 }));
    }

    #[test]
    fn a_mic_only_stop_names_one_diarize_pass_and_a_hybrid_names_two() {
        let mic_only = StopShape {
            retained_streams: 1,
            diarized_streams: 1,
            writes_playback: true,
            ..StopShape::default()
        };
        assert_eq!(
            stop_steps(mic_only),
            vec![
                StepReport::plain(Step::SavingAudio),
                StepReport::plain(Step::Diarizing),
                StepReport::plain(Step::WritingPlayback),
            ],
            "one stream each, so nothing to count"
        );
        let hybrid = StopShape {
            retained_streams: 2,
            removes_echo: true,
            diarized_streams: 2,
            writes_playback: true,
            ..StopShape::default()
        };
        assert_eq!(
            stop_steps(hybrid),
            vec![
                StepReport::counted(Step::SavingAudio, 1, 2),
                StepReport::counted(Step::SavingAudio, 2, 2),
                StepReport::plain(Step::RemovingEcho),
                StepReport::counted(Step::Diarizing, 1, 2),
                StepReport::counted(Step::Diarizing, 2, 2),
                StepReport::plain(Step::WritingPlayback),
            ],
            "the echo comes out of the mic before either stream is diarized"
        );
    }

    #[test]
    fn the_unify_pass_removes_each_hybrid_takes_echo_before_matching_speakers() {
        // Every take's lag is its own, so the joined mic is cancelled a take at
        // a time before it is diarized.
        let steps = stop_steps(StopShape {
            retained_streams: 2,
            removes_echo: true,
            diarized_streams: 2,
            writes_playback: true,
            unified_echo_takes: 2,
            unified_streams: 2,
            ..StopShape::default()
        });
        assert_eq!(
            &steps[steps.len() - 4..],
            &[
                StepReport::counted(Step::RemovingEcho, 1, 2),
                StepReport::counted(Step::RemovingEcho, 2, 2),
                StepReport::counted(Step::MatchingSpeakers, 1, 2),
                StepReport::counted(Step::MatchingSpeakers, 2, 2),
            ]
        );
    }

    #[test]
    fn a_multi_take_stop_names_the_unify_pass_it_used_to_hide() {
        // A second full diarize over the concatenated audio, which the
        // `Diarizing` step does not cover.
        let steps = stop_steps(StopShape {
            retained_streams: 2,
            diarized_streams: 2,
            writes_playback: true,
            unified_streams: 2,
            ..StopShape::default()
        });
        assert_eq!(
            &steps[steps.len() - 2..],
            &[
                StepReport::counted(Step::MatchingSpeakers, 1, 2),
                StepReport::counted(Step::MatchingSpeakers, 2, 2),
            ]
        );
    }

    #[test]
    fn a_stop_with_no_diarize_model_still_names_the_playback_write() {
        // ADR-0004: the take writes its session either way, so the step that
        // writes it runs either way.
        assert_eq!(
            stop_steps(StopShape {
                retained_streams: 1,
                diarized_streams: 0,
                writes_playback: true,
                ..StopShape::default()
            }),
            vec![
                StepReport::plain(Step::SavingAudio),
                StepReport::plain(Step::WritingPlayback),
            ]
        );
    }

    #[test]
    fn a_deferred_stop_names_nothing() {
        // It dispatched no chunks and lands on idle in a few hundred
        // milliseconds, so every label drawn for it would appear and vanish.
        assert!(stop_steps(StopShape {
            deferred: true,
            retained_streams: 2,
            removes_echo: true,
            diarized_streams: 2,
            writes_playback: true,
            unified_echo_takes: 2,
            unified_streams: 2,
        })
        .is_empty());
    }

    #[test]
    fn a_replay_names_every_take_then_the_unify_once() {
        let two_streams = TakeShape { removes_echo: true, diarized_streams: 2, writes_playback: true };
        let one_stream_take = TakeShape { diarized_streams: 1, writes_playback: true, ..TakeShape::default() };
        assert_eq!(
            replay_steps(&ReplayShape {
                takes: vec![two_streams, one_stream_take],
                unified_echo_takes: 1,
                unified_streams: 2,
            }),
            vec![
                StepReport::plain(Step::Transcribing),
                StepReport::plain(Step::RemovingEcho),
                StepReport::counted(Step::Diarizing, 1, 2),
                StepReport::counted(Step::Diarizing, 2, 2),
                StepReport::plain(Step::WritingPlayback),
                StepReport::plain(Step::Transcribing),
                StepReport::plain(Step::Diarizing),
                StepReport::plain(Step::WritingPlayback),
                StepReport::plain(Step::RemovingEcho),
                StepReport::counted(Step::MatchingSpeakers, 1, 2),
                StepReport::counted(Step::MatchingSpeakers, 2, 2),
            ],
            "no SavingAudio: a replay reads audio already on disk"
        );
    }

    #[test]
    fn a_take_that_transcribed_nothing_is_named_and_then_skipped() {
        // The run moves to the next take without diarizing it, so its text
        // stays retryable — and the bar must not claim a diarize that isn't
        // happening.
        assert_eq!(
            replay_steps(&ReplayShape {
                takes: vec![
                    TakeShape::default(),
                    TakeShape { diarized_streams: 1, writes_playback: true, ..TakeShape::default() },
                ],
                ..ReplayShape::default()
            }),
            vec![
                StepReport::plain(Step::Transcribing),
                StepReport::plain(Step::Transcribing),
                StepReport::plain(Step::Diarizing),
                StepReport::plain(Step::WritingPlayback),
            ]
        );
    }

    #[test]
    fn a_single_take_replay_never_names_the_unify() {
        assert_eq!(
            replay_steps(&ReplayShape {
                takes: vec![TakeShape { diarized_streams: 1, writes_playback: true, ..TakeShape::default() }],
                ..ReplayShape::default()
            })
            .iter()
            .filter(|r| r.step == Step::MatchingSpeakers)
            .count(),
            0
        );
    }

    #[test]
    fn no_counter_in_either_plan_reads_past_its_total() {
        let mut all = stop_steps(StopShape {
            retained_streams: 2,
            removes_echo: true,
            diarized_streams: 2,
            writes_playback: true,
            unified_echo_takes: 3,
            unified_streams: 2,
            ..StopShape::default()
        });
        all.extend(replay_steps(&ReplayShape {
            takes: vec![
                TakeShape { removes_echo: true, diarized_streams: 2, writes_playback: true },
                TakeShape { diarized_streams: 1, writes_playback: true, ..TakeShape::default() },
            ],
            unified_echo_takes: 1,
            unified_streams: 2,
        }));
        // And within one step the index only ever climbs.
        let mut last: Option<StepReport> = None;
        for r in all {
            if let Some(c) = r.counter {
                assert!(c.index >= 1 && c.index <= c.count, "{c:?}");
            }
            if let (Some(prev), Some(now)) = (last.and_then(|p: StepReport| {
                (p.step == r.step).then_some(p.counter)
            }).flatten(), r.counter) {
                assert!(now.index >= prev.index, "{prev:?} then {now:?}");
            }
            last = Some(r);
        }
    }

    fn one_stream(duration_ms: u64) -> TakeWork {
        TakeWork { streams: 1, duration_ms }
    }

    fn transcribing(done_ms: u64, total_ms: u64, take: u32, takes: u32) -> ReplaySnapshot {
        ReplaySnapshot {
            step: Step::Transcribing,
            counter: None,
            done_ms,
            total_ms,
            take,
            takes,
        }
    }

    #[test]
    fn a_single_stream_take_is_worth_its_own_duration() {
        let mut p = ReplayProgress::new(vec![one_stream(60_000)]);
        assert_eq!(p.snapshot(), transcribing(0, 60_000, 1, 1));
        p.note_chunk(15_000);
        assert_eq!(p.snapshot().done_ms, 15_000);
        p.finish_stream();
        assert_eq!(p.snapshot().done_ms, 60_000, "a finished stream is fully done");
    }

    #[test]
    fn a_two_stream_take_costs_twice_its_duration() {
        // Each retained stream is its own pass over the same audio.
        let mut p = ReplayProgress::new(vec![TakeWork { streams: 2, duration_ms: 60_000 }]);
        assert_eq!(p.snapshot().total_ms, 120_000);
        p.note_chunk(30_000);
        assert_eq!(p.snapshot().done_ms, 30_000);
        // The mic→sys handover: the second pass starts back at 0 in its own
        // stream, and the fraction must not follow it there.
        p.finish_stream();
        assert_eq!(p.snapshot().done_ms, 60_000);
        p.note_chunk(0);
        assert_eq!(p.snapshot().done_ms, 60_000);
        p.note_chunk(20_000);
        assert_eq!(p.snapshot().done_ms, 80_000);
        p.finish_stream();
        assert_eq!(p.snapshot().done_ms, 120_000);
    }

    #[test]
    fn several_takes_sum_and_number_themselves() {
        let mut p = ReplayProgress::new(vec![
            one_stream(60_000),
            TakeWork { streams: 2, duration_ms: 30_000 },
            one_stream(10_000),
        ]);
        assert_eq!(p.snapshot(), transcribing(0, 130_000, 1, 3));
        p.begin_take(0);
        p.finish_stream();
        p.begin_take(1);
        assert_eq!(p.snapshot(), transcribing(60_000, 130_000, 2, 3));
        p.note_chunk(10_000);
        assert_eq!(p.snapshot().done_ms, 70_000);
        p.finish_stream();
        p.finish_stream();
        p.begin_take(2);
        assert_eq!(p.snapshot(), transcribing(120_000, 130_000, 3, 3));
        p.finish_stream();
        assert_eq!(p.snapshot().done_ms, 130_000);
    }

    #[test]
    fn a_take_boundary_is_exact_even_if_a_stream_never_reported() {
        // `begin_take` snaps to everything the takes before it were worth, so a
        // replay that ended without a `finish_stream` can't leave the fraction
        // permanently short.
        let mut p = ReplayProgress::new(vec![one_stream(60_000), one_stream(60_000)]);
        p.begin_take(1);
        assert_eq!(p.snapshot().done_ms, 60_000);
    }

    #[test]
    fn progress_never_goes_backwards() {
        let mut p = ReplayProgress::new(vec![one_stream(60_000)]);
        p.note_chunk(30_000);
        // Chunks land as their transcribes return, which is not guaranteed to
        // be in order, and a duplicate is harmless.
        p.note_chunk(12_000);
        assert_eq!(p.snapshot().done_ms, 30_000);
        p.note_chunk(30_000);
        assert_eq!(p.snapshot().done_ms, 30_000);
        p.begin_take(0);
        assert_eq!(p.snapshot().done_ms, 30_000, "re-entering a take keeps its position");
    }

    #[test]
    fn a_chunk_can_claim_no_more_than_its_own_stream() {
        // A manifest duration is best-effort and can be 0 or short; a chunk
        // beyond it must not eat the next take's share, and nothing may exceed
        // the run's total.
        let mut p = ReplayProgress::new(vec![one_stream(10_000), one_stream(10_000)]);
        p.note_chunk(999_000);
        assert_eq!(p.snapshot().done_ms, 10_000);
        p.begin_take(1);
        p.note_chunk(999_000);
        assert_eq!(p.snapshot().done_ms, 20_000);
    }

    #[test]
    fn a_take_of_unknown_length_advances_only_when_its_stream_ends() {
        let mut p = ReplayProgress::new(vec![one_stream(0), one_stream(60_000)]);
        assert_eq!(p.snapshot().total_ms, 60_000);
        p.note_chunk(5_000);
        assert_eq!(p.snapshot().done_ms, 0, "no share to spend");
        p.finish_stream();
        assert_eq!(p.snapshot().done_ms, 0);
        p.begin_take(1);
        p.note_chunk(30_000);
        assert_eq!(p.snapshot().done_ms, 30_000);
    }

    /// Every snapshot one run emits, in order. Mirrors `transcribe_takes`'
    /// loop — per take: `begin_take`, one chunk per stream, `finish_stream`
    /// per stream, then the diarize pass's own steps — so the sequence the
    /// client sees can be asserted without an `AppHandle`. Change both
    /// together.
    fn run_snapshots(plan: Vec<TakeWork>) -> Vec<ReplaySnapshot> {
        let mut p = ReplayProgress::new(plan.clone());
        let mut out = vec![p.snapshot()];
        for (i, take) in plan.iter().enumerate() {
            p.begin_take(i);
            out.push(p.snapshot());
            for _ in 0..take.streams {
                p.note_chunk(take.duration_ms / 2);
                out.push(p.snapshot());
                p.finish_stream();
                out.push(p.snapshot());
            }
            for report in take_steps(TakeShape {
                removes_echo: take.streams == 2,
                diarized_streams: take.streams,
                writes_playback: true,
            }) {
                p.begin_step(report.step, report.counter);
                out.push(p.snapshot());
            }
        }
        out
    }

    #[test]
    fn a_multi_take_run_alternates_transcribing_and_diarizing() {
        let seq = run_snapshots(vec![
            TakeWork { streams: 2, duration_ms: 60_000 },
            one_stream(30_000),
        ]);
        // Every take's steps, in order, and the run never ends on
        // `Transcribing` — nor on a step belonging to an earlier take.
        let mut steps: Vec<(Step, u32)> = Vec::new();
        for s in &seq {
            if steps.last() != Some(&(s.step, s.take)) {
                steps.push((s.step, s.take));
            }
        }
        assert_eq!(
            steps,
            vec![
                (Step::Transcribing, 1),
                (Step::RemovingEcho, 1),
                (Step::Diarizing, 1),
                (Step::WritingPlayback, 1),
                (Step::Transcribing, 2),
                (Step::Diarizing, 2),
                (Step::WritingPlayback, 2),
            ]
        );
    }

    #[test]
    fn the_fraction_never_decreases_across_a_diarize_boundary() {
        // Every step past the replay reports the position it reached, and the
        // next take resumes from it — a bar that dropped back to the previous
        // take's start would read as work being redone (#188).
        let seq = run_snapshots(vec![
            TakeWork { streams: 2, duration_ms: 60_000 },
            one_stream(30_000),
            TakeWork { streams: 2, duration_ms: 10_000 },
        ]);
        for pair in seq.windows(2) {
            assert!(
                pair[1].done_ms >= pair[0].done_ms,
                "{} then {}",
                pair[0].done_ms,
                pair[1].done_ms
            );
        }
        assert_eq!(seq.last().unwrap().done_ms, 170_000, "the whole run is spent");
    }

    #[test]
    fn a_replay_run_reports_both_halves_of_every_take() {
        let t = ReplayTimings {
            takes: vec![
                ReplayTakeTimings {
                    index: 1,
                    streams: 2,
                    audio_ms: 1_054_000,
                    transcribe_ms: 175_000,
                    diarize_ms: 108_000,
                    echo_ms: Some(17_000),
                    playback_ms: 9_000,
                },
                ReplayTakeTimings {
                    index: 2,
                    streams: 1,
                    audio_ms: 60_000,
                    transcribe_ms: 9_000,
                    diarize_ms: 4_000,
                    echo_ms: None,
                    playback_ms: 1_000,
                },
            ],
            unify_ms: 62_000,
            unify_echo_ms: Some(18_000),
            total_ms: 296_000,
        };
        assert_eq!(
            t.summary(),
            "replay timings: total=296000ms unify=62000 unify_echo=18000 takes=2 \
             [1: streams=2 audio=1054000 transcribe=175000 diarize=108000 echo=17000 playback=9000] \
             [2: streams=1 audio=60000 transcribe=9000 diarize=4000 echo=- playback=1000]"
        );
        // The file is the same shape as a stop's, so `merge_timings` is shared.
        let merged = merge_timings(None, &t);
        let takes = merged["timings"]["takes"].as_array().unwrap();
        assert_eq!(takes.len(), 2);
        for key in [
            "index",
            "streams",
            "audio_ms",
            "transcribe_ms",
            "diarize_ms",
            "playback_ms",
        ] {
            assert!(takes[0][key].is_u64(), "{key} must be an integer");
        }
        // Every named step is answerable from the file — the unify pass is the
        // one the run doesn't spend per take (#189).
        assert!(merged["timings"]["unify_ms"].is_u64());
        assert!(merged["timings"]["total_ms"].is_u64());
        // The echo pass runs only for a take with a system stream beside it,
        // so a take without one says nothing rather than zero.
        assert_eq!(takes[0]["echo_ms"], 17_000);
        assert!(takes[1].get("echo_ms").is_none());
        assert_eq!(merged["timings"]["unify_echo_ms"], 18_000);
    }

    #[test]
    fn timings_merge_into_the_diagnostics_json_without_displacing_it() {
        let t = StopTimings {
            sidecar_shutdown_ms: 120,
            reader_wait_ms: 4,
            drain_ms: 9_000,
            drain_pending_chunks: 3,
            keep_audio_ms: 40,
            detect_language_ms: 1,
            diarize_mic_ms: Some(21_000),
            diarize_sys_ms: None,
            echo_ms: Some(4_000),
            playback_assets_ms: 300,
            finalize_session_ms: 12,
            unify_ms: 0,
            unify_echo_ms: None,
            temp_cleanup_ms: 7,
            total_ms: 30_484,
            diagnostics_path: Some(PathBuf::from("/tmp/community1-mic.json")),
        };
        let existing = serde_json::json!({ "engine": "community1", "mic_segments": [] });
        let merged = merge_timings(Some(existing), &t);
        assert_eq!(merged["engine"], "community1");
        let timings = &merged["timings"];
        for key in [
            "sidecar_shutdown_ms",
            "reader_wait_ms",
            "drain_ms",
            "drain_pending_chunks",
            "keep_audio_ms",
            "detect_language_ms",
            "playback_assets_ms",
            "finalize_session_ms",
            "unify_ms",
            "temp_cleanup_ms",
            "total_ms",
        ] {
            assert!(timings[key].is_u64(), "{key} must be an integer millisecond count");
        }
        assert_eq!(timings["diarize_mic_ms"], 21_000);
        // A stream that wasn't diarized says nothing rather than zero.
        assert!(timings.get("diarize_sys_ms").is_none());
        assert_eq!(timings["echo_ms"], 4_000);
        assert!(timings.get("unify_echo_ms").is_none());
        assert!(t.summary().contains(" echo=4000 "), "{}", t.summary());
        assert!(t.summary().contains(" unify_echo=- "), "{}", t.summary());
        // The merge target is bookkeeping for the writer, not part of the dump.
        assert!(timings.get("diagnostics_path").is_none());

        // No diarize diagnostics were written (no model, no chunks): the
        // timings still land, in an object of their own.
        let alone = merge_timings(None, &t);
        assert!(alone["timings"]["total_ms"].is_u64());
    }

    #[test]
    fn trail_keeps_last_n_words() {
        let mut t = TranscriptTrail::new(5);
        t.push("one two three");
        t.push("four five six");
        // capacity 5, total seen 6 words → drops "one"
        assert_eq!(t.as_prompt(), Some("two three four five six".to_string()));
    }

    #[test]
    fn trail_returns_none_when_empty() {
        let t = TranscriptTrail::new(10);
        assert_eq!(t.as_prompt(), None);
    }

    #[test]
    fn trail_caps_at_max_when_pushing_long_text() {
        let mut t = TranscriptTrail::new(3);
        t.push("alpha beta gamma delta epsilon");
        assert_eq!(t.as_prompt(), Some("gamma delta epsilon".to_string()));
    }

    #[test]
    fn trail_clear_drops_history() {
        let mut t = TranscriptTrail::new(5);
        t.push("hello world");
        t.clear();
        assert_eq!(t.as_prompt(), None);
    }

    #[test]
    fn trail_collapses_trailing_word_repetition() {
        let mut t = TranscriptTrail::new(50);
        t.push("yes yes yes yes yes");
        // Five reps of a single-word phrase collapse to one. Otherwise the
        // next chunk's prompt would be "yes yes yes yes yes" and bias the
        // decoder toward another "yes" loop.
        assert_eq!(t.as_prompt(), Some("yes".to_string()));
    }

    #[test]
    fn trail_collapses_trailing_phrase_repetition() {
        let mut t = TranscriptTrail::new(100);
        t.push("Er det en bok? Er det en bok? Er det en bok?");
        // The four-word phrase repeats three times → collapse to one copy.
        assert_eq!(t.as_prompt(), Some("Er det en bok?".to_string()));
    }

    #[test]
    fn trail_preserves_unique_repetitions_with_different_words_around() {
        let mut t = TranscriptTrail::new(50);
        t.push("hello world hello friend");
        // Not a contiguous N-gram repeat — leave it alone.
        assert_eq!(t.as_prompt(), Some("hello world hello friend".to_string()));
    }

    #[test]
    fn trail_collapse_is_case_insensitive() {
        let mut t = TranscriptTrail::new(50);
        t.push("Yes YES yes");
        // Casing varies but the words are the same → collapse.
        // The collapse strips trailing duplicates, leaving the earliest copy.
        assert_eq!(t.as_prompt(), Some("Yes".to_string()));
    }

    #[test]
    fn sidecar_event_deserializes_diagnostic() {
        // The sidecar emits {"event":"diagnostic","message":"..."} when it
        // recovers mic capture after an audio device change. `rename_all =
        // "snake_case"` must map the `Diagnostic` variant to the "diagnostic"
        // tag — lock that contract so a rename on either side can't silently
        // drop the notice.
        let json = r#"{"event":"diagnostic","message":"device changed"}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Diagnostic { message, input_device } => {
                assert_eq!(message, "device changed");
                assert_eq!(input_device, None);
            }
            _ => panic!("expected Diagnostic variant"),
        }
    }

    #[test]
    fn a_recovery_diagnostic_keeps_its_device_out_of_the_message() {
        // #174: the device name must not be interpolated into `message`, which
        // the reader loop logs to stderr verbatim. It arrives as its own field
        // and the user-facing sentence is composed from the two.
        let json = r#"{"event":"diagnostic","message":"Audio input device changed; microphone capture resumed.","input_device":"Michael's AirPods Pro"}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Diagnostic { message, input_device } => {
                assert!(!message.contains("AirPods"), "device leaked into the logged message");
                assert_eq!(input_device.as_deref(), Some("Michael's AirPods Pro"));
            }
            _ => panic!("expected Diagnostic variant"),
        }
    }

    #[test]
    fn an_error_event_carries_its_code_and_detail() {
        let json = r#"{"event":"error","code":"import_open_failed","message":"import open a.m4a: bad","detail":"bad","file":"a.m4a"}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Error { code, detail, file, .. } => {
                assert_eq!(code, Some(crate::interface_language::errors::SidecarCode::ImportOpenFailed));
                assert_eq!(detail.as_deref(), Some("bad"));
                assert_eq!(file.as_deref(), Some("a.m4a"));
            }
            _ => panic!("expected Error variant"),
        }
    }

    #[test]
    fn an_older_sidecars_error_event_still_reads() {
        let json = r#"{"event":"error","message":"mic engine: gone"}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Error { message, code, .. } => {
                assert_eq!(message, "mic engine: gone");
                assert_eq!(code, None);
            }
            _ => panic!("expected Error variant"),
        }
    }

    #[test]
    fn the_mac_going_to_sleep_reaches_the_reader() {
        let json = r#"{"event":"sleep"}"#;
        assert!(matches!(serde_json::from_str::<SidecarEvent>(json).unwrap(), SidecarEvent::Sleep));
    }

    #[test]
    fn heartbeat_carries_the_input_device_name() {
        // #174: the heartbeat names the input device the mic tap is actually
        // on, so the no-audio warning can say *which* device it isn't
        // hearing instead of "check your microphone".
        let json = r#"{"event":"heartbeat","mic_frames":1,"sys_frames":2,"chunks":0,"mic_peak":0.0,"sys_peak":0.1,"input_device":"AirPods Pro"}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Heartbeat { input_device, .. } => {
                assert_eq!(input_device.as_deref(), Some("AirPods Pro"));
            }
            _ => panic!("expected Heartbeat variant"),
        }
    }

    #[test]
    fn heartbeat_without_an_input_device_still_deserializes() {
        // The sidecar binary is SHA-stamp cached and bundled separately from
        // the Rust build, so a newer app genuinely can meet an older sidecar
        // that emits no `input_device`. That must degrade to "unknown
        // device" (the warning falls back to its old copy), never to a
        // dropped heartbeat — the heartbeat also carries the level meters
        // and the chunk counter that reveal this whole class of fault.
        let json = r#"{"event":"heartbeat","mic_frames":1,"sys_frames":2,"chunks":0,"mic_peak":0.0,"sys_peak":0.1}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::Heartbeat { input_device, mic_frames, .. } => {
                assert_eq!(input_device, None);
                assert_eq!(mic_frames, 1);
            }
            _ => panic!("expected Heartbeat variant"),
        }
    }

    // -----------------------------------------------------------------------
    // capture_timing
    // -----------------------------------------------------------------------

    /// A take as the sidecar would report it: sys starts 372 ms after the mic,
    /// loses 12 ms to one delivery gap, and after a pause resumes 500 ms after
    /// the mic does. Shaped the way JSONSerialization writes it — integral
    /// doubles come out as integers.
    const CAPTURE_TIMING_EVENT: &str = r#"{"event":"capture_timing","version":1,"gap_threshold_ms":5,
        "streams":[
          {"source":"mic","frames_written":1440000,"intervals":[
            {"opened_by":"start","start_frame":0,"first_stamp_ms":120,"first_arrival_ms":212.5,"stamp_from_arrival":false,
             "last_end_stamp_ms":50120,"last_arrival_ms":50205.1,"media_ms":50000,"in_rate":48000,"out_frames":800000,
             "buffers":586,"gaps":0,"gap_ms":0,"max_gap_ms":0,"overlaps":0,"overlap_ms":0,"max_jitter_ms":0.021},
            {"opened_by":"resume","start_frame":800000,"first_stamp_ms":60100,"first_arrival_ms":60190,"stamp_from_arrival":false,
             "last_end_stamp_ms":100100,"last_arrival_ms":100190,"media_ms":40000,"in_rate":48000,"out_frames":640000,
             "buffers":469,"gaps":0,"gap_ms":0,"max_gap_ms":0,"overlaps":0,"overlap_ms":0,"max_jitter_ms":0.02}]},
          {"source":"sys","frames_written":1426176,"intervals":[
            {"opened_by":"start","start_frame":0,"first_stamp_ms":492,"first_arrival_ms":503.2,"stamp_from_arrival":false,
             "last_end_stamp_ms":50130,"last_arrival_ms":50141,"media_ms":49626,"in_rate":48000,"out_frames":794016,
             "buffers":2326,"gaps":1,"gap_ms":12,"max_gap_ms":12,"overlaps":0,"overlap_ms":0,"max_jitter_ms":0.001,
             "jumps":[[400000,12]]},
            {"opened_by":"resume","start_frame":794016,"first_stamp_ms":60600,"first_arrival_ms":60611,"stamp_from_arrival":false,
             "last_end_stamp_ms":100110,"last_arrival_ms":100121,"media_ms":39510,"in_rate":48000,"out_frames":632160,
             "buffers":1852,"gaps":0,"gap_ms":0,"max_gap_ms":0,"overlaps":0,"overlap_ms":0,"max_jitter_ms":0.001}]}],
        "devices":{
          "input":{"transport":"bltn","nominal_rate":48000,"latency_frames":0,"safety_offset_frames":144,"buffer_frames":512,"stream_latency_frames":50,"clock_domain":0},
          "output":{"transport":"bltn","nominal_rate":48000,"latency_frames":400,"safety_offset_frames":150,"buffer_frames":512,"stream_latency_frames":0,"clock_domain":0}}}"#;

    fn capture_timing() -> CaptureTiming {
        match serde_json::from_str::<SidecarEvent>(CAPTURE_TIMING_EVENT).unwrap() {
            SidecarEvent::CaptureTiming(t) => t,
            _ => panic!("expected CaptureTiming variant"),
        }
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-6
    }

    #[test]
    fn capture_timing_parses_from_the_sidecars_shape() {
        let t = capture_timing();
        assert_eq!(t.version, 1);
        assert_eq!(t.streams.len(), 2);
        let sys = t.stream(ChunkSource::Sys).unwrap();
        assert_eq!(sys.frames_written, 1_426_176);
        assert_eq!(sys.intervals[1].opened_by, "resume");
        assert_eq!(sys.gap_count(), 1);
        assert_eq!(sys.intervals[0].jumps, vec![(400_000, 12.0)]);
        assert!(sys.intervals[1].jumps.is_empty());
        assert_eq!(t.devices.output.as_ref().unwrap().transport.as_deref(), Some("bltn"));
    }

    #[test]
    fn the_start_offset_is_how_much_later_sys_began() {
        assert!(close(capture_timing().start_offset_ms().unwrap(), 372.0));
    }

    #[test]
    fn the_offsets_read_wav_positions_once_each_stream_opens_with_a_pad() {
        // Placed on one epoch: each WAV opens with silence up to its first
        // stamp, so index 0 of both is the same instant.
        let mut t = capture_timing();
        for (source, pad) in [(ChunkSource::Mic, 1_920), (ChunkSource::Sys, 7_872)] {
            let s = t.streams.iter_mut().find(|s| s.source == source).unwrap();
            s.intervals[0].start_frame = pad;
            s.frames_written += pad;
        }
        assert!(close(t.start_offset_ms().unwrap(), 0.0));
        // What's left is what the take accumulated after its start.
        assert!(close(t.end_offset_ms().unwrap(), 502.0));
    }

    #[test]
    fn the_end_offset_carries_what_the_take_accumulated() {
        // 372 ms at the start, 12 ms of sys the stream never delivered, and
        // 490 ms more of sys than mic lost across the pause (the mic was dark
        // 50.12 s → 60.1 s, sys 50.13 s → 60.6 s).
        assert!(close(capture_timing().end_offset_ms().unwrap(), 874.0));
    }

    #[test]
    fn a_stream_that_never_delivered_leaves_the_offsets_unknown() {
        let mut t = capture_timing();
        t.streams.retain(|s| s.source == ChunkSource::Mic);
        assert_eq!(t.start_offset_ms(), None);
        assert_eq!(t.end_offset_ms(), None);
        assert!(t.summary().contains("sys absent"));
    }

    #[test]
    fn an_older_capture_timing_with_missing_fields_still_parses() {
        // The sidecar is stamp-cached apart from the Rust build: whatever it
        // leaves out must default rather than drop the event.
        let json = r#"{"event":"capture_timing","streams":[{"source":"sys","intervals":[{"first_stamp_ms":5}]}]}"#;
        match serde_json::from_str::<SidecarEvent>(json).unwrap() {
            SidecarEvent::CaptureTiming(t) => {
                assert_eq!(t.stream(ChunkSource::Sys).unwrap().intervals[0].gaps, 0);
                assert_eq!(t.devices, CaptureDevices::default());
            }
            _ => panic!("expected CaptureTiming variant"),
        }
    }

    #[test]
    fn device_latency_counts_the_io_buffer_only_on_the_output() {
        let t = capture_timing();
        let input = t.devices.input.as_ref().unwrap().latency_ms(false).unwrap();
        let output = t.devices.output.as_ref().unwrap().latency_ms(true).unwrap();
        assert!(close(input, 194.0 / 48.0));
        assert!(close(output, 1062.0 / 48.0));
    }

    #[test]
    fn drift_is_what_the_stamps_span_beyond_the_audio_and_its_gaps() {
        let t = capture_timing();
        let sys = t.stream(ChunkSource::Sys).unwrap();
        // 49 638 ms of stamps = 49 626 ms of audio + a 12 ms gap: no drift.
        assert!(close(sys.intervals[0].drift_ppm().unwrap(), 0.0));
        let drifting = DeliveryInterval {
            first_stamp_ms: 0.0,
            last_end_stamp_ms: 60_030.0,
            media_ms: 60_000.0,
            ..Default::default()
        };
        assert!(close(drifting.drift_ppm().unwrap(), 500.0));
        let arrival_stamped = DeliveryInterval { stamp_from_arrival: true, ..drifting.clone() };
        assert_eq!(arrival_stamped.drift_ppm(), None);
        let too_short = DeliveryInterval { media_ms: 2_000.0, last_end_stamp_ms: 2_001.0, ..drifting };
        assert_eq!(too_short.drift_ppm(), None);
    }

    #[test]
    fn the_capture_timing_summary_reads_the_offsets_and_devices() {
        let line = capture_timing().summary();
        assert!(line.contains("sys starts +372.0ms after mic, +874.0ms by the end"), "{line}");
        assert!(line.contains("sys 89.1s in 2 interval(s), 1 gap(s) 12.0ms"), "{line}");
        assert!(line.contains("out built-in 22.1ms"), "{line}");
    }

    #[test]
    fn the_alignment_written_beside_the_timing_serializes_its_sources() {
        let a = capture_timing().alignment();
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["streams"][0]["source"], "mic");
        assert_eq!(v["streams"][1]["gaps"], 1);
        assert!(close(v["start_offset_ms"].as_f64().unwrap(), 372.0));
    }

    // -----------------------------------------------------------------------
    // CaptureSink (#146)
    // -----------------------------------------------------------------------

    #[test]
    fn live_capture_transcribes_and_streams() {
        let sink = CaptureSink::new(SinkMode::Live);
        assert!(sink.transcribes_on_arrival());
        assert!(sink.streams_to_note());
    }

    #[test]
    fn a_deferred_capture_transcribes_nothing() {
        // The whole point: chunks are written and never dispatched, so the Mac
        // stays quiet for the length of the meeting.
        let sink = CaptureSink::new(SinkMode::Deferred);
        assert!(!sink.transcribes_on_arrival());
        assert!(!sink.streams_to_note());
    }

    #[test]
    fn a_replay_transcribes_without_touching_the_transcript() {
        // Its text reaches the note once, from the timeline rebuild — so a
        // replay that dies half-way leaves no text behind that no timeline
        // accounts for (ADR-0004).
        let sink = CaptureSink::new(SinkMode::Replay {
            source: ChunkSource::Mic,
        });
        assert!(sink.transcribes_on_arrival());
        assert!(!sink.streams_to_note());
    }

    #[test]
    fn a_replay_overrides_the_source_the_sidecar_reported() {
        // The sidecar's `--import` mode writes through its mic writers whatever
        // it is fed, so a replay of a retained `sys.wav` would otherwise land
        // every chunk on the mic side and make a call look in-person.
        let sink = CaptureSink::new(SinkMode::Replay {
            source: ChunkSource::Sys,
        });
        assert_eq!(sink.resolve_source(ChunkSource::Mic), ChunkSource::Sys);
        // A live capture trusts the event — the two streams are real there.
        let live = CaptureSink::new(SinkMode::Live);
        assert_eq!(live.resolve_source(ChunkSource::Sys), ChunkSource::Sys);
        assert_eq!(live.resolve_source(ChunkSource::Mic), ChunkSource::Mic);
    }

    #[test]
    fn for_stream_shares_one_chunk_log_across_a_takes_two_streams() {
        // Both retained streams of one take have to accumulate into a single
        // log: the diarize pass reads mic-vs-sys presence to tell an in-person
        // meeting from a call, and two separate logs would make every take
        // look single-stream.
        let base = CaptureSink::new(SinkMode::Replay {
            source: ChunkSource::Mic,
        });
        let mic = base.for_stream(ChunkSource::Mic);
        let sys = base.for_stream(ChunkSource::Sys);
        mic.chunk_log.lock().push(ChunkRecord {
            source: ChunkSource::Mic,
            start_ms: 0,
            text: "hei".into(),
            words: vec![],
            detected_language: None,
        });
        sys.chunk_log.lock().push(ChunkRecord {
            source: ChunkSource::Sys,
            start_ms: 10,
            text: "hallo".into(),
            words: vec![],
            detected_language: None,
        });
        assert_eq!(base.chunk_log.lock().len(), 2);
        // Trails stay per-source, though: each stream is its own conversation.
        mic.trail(ChunkSource::Mic).lock().push("hei");
        assert_eq!(sys.trail(ChunkSource::Sys).lock().as_prompt(), None);
        assert_eq!(
            base.trail(ChunkSource::Mic).lock().as_prompt(),
            Some("hei".to_string())
        );
    }
}
