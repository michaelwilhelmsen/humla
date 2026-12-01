# Windows port of Humla: technical plan

Context: Rana kommune tender (Windows PCs, Citrix, central rollout by signed MSI). Checklist k01-k05, o01.
Source tags: [DOK] primary source with URL, [SANNSYNLIG] secondary only, [IKKE FUNNET] searched, not found.

## Sammendrag

- Most of the backend already compiles off macOS (CPU whisper, stubs for policy and notifications). The work is concentrated in capture, diarization and packaging.
- **Dangerous default:** off macOS `keychain.rs` uses an in-memory mock store, so a naive Windows build loses all secrets on restart. Fix: `windows-native-keyring-store` 1.1.0 (S).
- **Capture is Unix-coupled:** pause/resume/stop use `SIGUSR1/SIGUSR2/SIGTERM` and `setsid`; a Windows sidecar needs a new control channel (M). Recommended: a Rust sidecar on the `wasapi` crate 0.27.0 keeping the JSON event contract (L).
- **Diarization is the real research risk:** FluidAudio is Apple-only; no ONNX Nemotron 3 found. sherpa-onnx (pyannote-3.0) is the available baseline and is the same class as the engine ADR-0005 found unreliable on Auto. No CPU timing found.
- **Whisper on CPU laptops:** large-class NB-Whisper will not be real time; NB's own card recommends a GPU for medium/large. Ship `vulkan` and CPU builds; default to deferred transcription without GPU.
- **AAC:** Media Foundation AAC needs 44.1/48 kHz and 96 kbps or more (Humla writes 32 kbps today): ~3x larger files.
- MSI needs a Windows build host and WiX v3; Tauri updater cannot elevate, so per-machine installs should have the updater off by policy. Group Policy maps cleanly: `read_forced()` is the only macOS seam, plus an ADMX file.
- **Citrix:** with Teams optimisation the far-end audio is rendered on the endpoint, so server-side loopback records silence. Recording must run on the endpoint (thin recorder), and a server-side pipeline does not exist yet (L).

## 1. Audio capture (k01)
### 1.1 On macOS
- `audio-capture/Sources/audio-capture/main.swift` (+ `StreamTiming.swift`): one Swift binary. Mic via `AVAudioEngine`, system audio via `SCStream` (`SystemAudioOutput`). Subcommands `status`, `request-microphone`, `request-screen`, a replay mode with no live capture.
- One `ChunkWriter` per source (`mic`, `sys`): peak-based VAD (`vadFrameThreshold` 0.008), min 1.0 s / max 15 s / 500 ms silence, plus a `FullRecordingWriter` per stream. Parent-death watchdog, heartbeat, pause, `--keep-awake`.
- Rust side: `commands/capture.rs` spawns it (`setsid`) and reads JSON events (`chunk`, `full_recording`, diagnostics); `recording.rs` owns `LiveCapture`, `CaptureSink`, `ChunkSource::{Mic,Sys}`. `echo-probe` measured sys starting ~296 ms late, so stream timestamps matter.
- `afconvert` (macOS binary) produces the AAC playback M4A: `commands/export.rs` (~l.193, 311, 329, 485), `commands/playback.rs` (l.109, 146), plus `afinfo` in `export.rs:246`. Import of m4a/mp3 also relies on AVFoundation decoding in the sidecar.
- Control channel: `commands/capture.rs` pauses/resumes the sidecar with `libc::kill(pid, SIGUSR1/SIGUSR2)` (l.339, 353) and stops it with SIGTERM (l.378, 752), and starts it under `libc::setsid()` (l.499; also `commands/import.rs:140`). `libc` is an unconditional dependency. None of this compiles or works on Windows: the sidecar needs a stdin-command or named-pipe control channel, and Rust a Windows spawn path (job object so the child dies with the parent). Effort M, and it touches the Mac path too, so do it once for both.

### 1.2 Windows replacement
**Facts**
- WASAPI loopback captures the mix of the render endpoint; shared mode only; event-driven loopback works from Windows 10 1703; DRM-protected streams are not captured [DOK https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording, page dated 2025-04-16]. Loopback is the mix of all sessions on the machine; Remote Desktop audio redirection creates per-session devices that appear only in that session (same page).
- `cpal` 0.18.2, Apache-2.0, updated 2026-08-16, ~29.5M downloads; default Windows backend WASAPI, Windows 10+, MSRV 1.85 [DOK https://crates.io/api/v1/crates/cpal ; https://github.com/RustAudio/cpal]. Opening a WASAPI output device as an input transparently enables loopback [SANNSYNLIG: search snippet of docs.rs cpal 0.18.1 `host/wasapi/mod.rs`, not opened].
- `wasapi` crate 0.27.0, MIT, updated 2026-11-06, ~553k downloads; supports loopback, event-driven and polled buffering, and has a `record_application` example (per-application capture) and `processes` example [DOK https://crates.io/api/v1/crates/wasapi ; https://github.com/HEnquist/wasapi-rs]. Process-loopback minimum Windows build not verified here.

**Options**
| Option | For | Against |
|---|---|---|
| `cpal` for both streams | one dependency, cross-platform API, already the de-facto crate | no per-process loopback in its README; device-change and timestamp control not verified; two streams mean two `Stream`s and our own clocks |
| `wasapi` crate (thin bindings) | loopback, event-driven timing and per-application capture are in its README/examples; QPC timestamps are reachable through the raw API (not verified) | Windows-only code; we write the capture loop |
| C++/Rust sidecar mirroring `audio-capture` | keeps the Rust<->sidecar JSON event contract unchanged; crash isolation; parent-death watchdog already a pattern | a second binary to build and sign |

**Recommendation.** A Rust sidecar crate `audio-capture-win` using the `wasapi` crate, emitting the same JSON events and writing the same chunk/full WAVs, so `commands/capture.rs`, `recording.rs` and the whole post-stop chain stay untouched. The VAD chunker (`ChunkWriter`) is pure logic and is rewritten in Rust; put it in a shared crate and ideally test vectors pinned against the Swift output. Two independent `IAudioClient`s (capture on the default capture endpoint, loopback on the default render endpoint) keep the streams separate, honouring the "no mixdown" rule.

**Windows-specific points**
- Device change: subscribe to `IMMNotificationClient` (default device changed, device removed); on a change, reopen the client and keep writing into the same chunk/full writer, inserting silence for the gap. Loopback delivers no packets when nothing plays, so the writer must synthesise silence by wall clock (QPC) rather than wait for data [SANNSYNLIG: known WASAPI behaviour; verify in spike].
- Format: the shared-mode mix format is whatever the device runs (often 48 kHz float stereo); resample to 16 kHz mono in the sidecar (e.g. `rubato`; not verified here).
- Privacy: Windows has a microphone privacy toggle (Settings > Privacy); loopback needs no permission prompt [SANNSYNLIG]. Replace `request-microphone` / `request-screen` with a status check.
- Headsets: Bluetooth hands-free profile switches the mic and render format mid-call; test explicitly.

## 2. Diarization (k02)
### 2.1 On macOS
- `speaker-diarize/Sources/speaker-diarize/main.swift`: subcommands `status`, `download`, `delete`, diarize. Two engines through FluidAudio 0.17.4 (pinned): `Nemotron3Diarizer` with `Nemotron3Config.fast128` (default, ADR-0005) and `OfflineDiarizerManager` (community-1: pyannote segmentation + VBx). Only the clustering threshold logic is in `Sources/DiarizeCore/ClusteringThreshold.swift`.
- Rust: `diarize.rs` (`choose_engine`, `engine_preference`, model lifecycle), `commands/diarization.rs` (`diarize_and_apply`, `diarize_and_maybe_clean`, `EchoPass`), `echo.rs`. Mirrors in `src/lib/diarizeEngine.ts`. Output contract: speaker segments per stream.
- The echo pass (`echo.rs`, `crates/echo-probe`: `delay`, `aec` modules) is pure Rust FFT code with no Apple dependency; it ports as is [source: Cargo.toml comment, not audited line by line].

### 2.2 Windows replacement
**Facts**
- FluidAudio is Apple-only (Swift, Core ML bundles); no ONNX, Linux or Windows support stated; a Windows option is "in development" as a separate project, `fluid-server` [DOK https://github.com/FluidInference/FluidAudio].
- Nemotron 3 Diarization: ~100M parameters, up to 8 speakers, licence OpenMDW-1.1, NeMo/PyTorch; ONNX not mentioned on the card [DOK https://huggingface.co/nvidia/Nemotron-3-Diarization]. NVIDIA's DER vs the older Sortformer v2.1: AMI SDM 11.14 vs 21.42, NOTSOFAR1 SC 11.00 vs 30.49 (same page). Other search results describe the licence differently (evaluation-only for a preview); read the card before shipping weights [SANNSYNLIG, conflicting].
- The card mentions local GGUF use via NeMo-Speech.cpp, described as NVIDIA's Apache-2.0 C++/ggml runtime with CPU/CUDA/Metal/Vulkan backends [SANNSYNLIG: web-search summaries only; I could not open the repo or confirm a Windows build or Nemotron 3 support]. Third-party GGUF conversions of Nemotron 3 Diarization exist (Mixpeek listings) [SANNSYNLIG].
- `pyannote/segmentation-3.0`: MIT, but gated on Hugging Face (login and conditions); 10 s windows, 7-class powerset output; does not diarize full recordings alone; trained on AMI, DIHARD, VoxConverse [DOK https://huggingface.co/pyannote/segmentation-3.0].
- sherpa-onnx offers `sherpa-onnx-pyannote-segmentation-3-0` and `sherpa-onnx-reverb-diarization-v1`, each with 3D-Speaker or NeMo embedding extractors, `model.onnx` and `model.int8.onnx` [DOK https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/index.html]. The page gives no RTF numbers and does not mention Windows. Rust binding `sherpa-rs` 0.6.8, MIT, last release 2025-10-05, ~108k downloads [DOK https://crates.io/api/v1/crates/sherpa-rs] (13 months old: check it tracks current sherpa-onnx).
- `pyannote-rs` (MIT): segmentation-3.0 + wespeaker-voxceleb-resnet34-LM on onnxruntime, "1 hour in less than a minute on CPU" (no hardware stated), DirectML on Windows; release cadence unclear [DOK https://github.com/thewh1teagle/pyannote-rs].

**Options**
| Option | Quality vs Nemotron 3 | Effort | Risk |
|---|---|---|---|
| A. pyannote-seg-3.0 + embedding + clustering via sherpa-onnx (C API in a sidecar, or sherpa-rs) | roughly community-1 class: the same family as the engine ADR-0005 found collapsing meetings on Auto | S-M | the "Auto collapses to one speaker" failure returns unless the clustering is tuned; MIT licences clean |
| B. Nemotron 3 via NeMo-Speech.cpp / GGUF (ggml, CPU/Vulkan) | NVIDIA's DER, same model as the Mac default | M-L | Windows build and CPU speed unverified; licence to confirm; young runtime |
| C. Nemotron 3 exported to ONNX and run in `ort` | same as B | L | no export published as far as I found; 8-speaker cache state makes streaming export non-trivial |

**Recommendation.** Ship A as the baseline behind the existing `diarize::Engine` seam (a third engine, `sherpa`), and spike B in parallel. Make Nemotron the Windows default only if the spike shows acceptable CPU time and identical segments to the Mac on the same test audio. No CPU timing for a one-hour meeting on a municipal laptop was found for any option: [IKKE FUNNET: søkte etter «sherpa-onnx diarization RTF»]. The pyannote-rs claim (under a minute per hour) is the only number and is unverified; budget a spike to measure on an i5-class laptop with 8 GB RAM.

Note for tender text: diarization on Windows will differ from the Mac result; do not promise parity until the spike runs on Norwegian meeting audio (the Mac Nemotron evidence is itself thin, ADR-0005).

## 3. Local Whisper (k03)
### 3.1 On macOS
- `src-tauri/src/local_whisper.rs` (`SharedContext`, `prewarm()`, `Preset`, `ModelKind`), `stt/local.rs` adapter. `Cargo.toml`: `whisper-rs 0.16` with `raw-api` everywhere and `metal` under `[target.'cfg(target_os = "macos")']` only; elsewhere whisper.cpp builds for CPU (the Linux dev/cloud path). Models: `large-v3-turbo-q5` (~547 MB), `large-v3-q5`, `large-v2-q5`, `medium-q5`, `nb-whisper-large-q5` (~1.1 GB), downloaded from Hugging Face.
- Rust inference runs in `spawn_blocking`. No Metal-specific code outside the Cargo feature and the Metal library step in `pnpm dmg`.

### 3.2 Windows replacement
**Facts**
- whisper-rs 0.16.0 features: `cuda`, `vulkan`, `openblas`, `openmp`, `hipblas`, `intel-sycl`, `coreml`, `metal`; none on by default [DOK https://codeberg.org/tazz4843/whisper-rs/raw/branch/master/Cargo.toml and https://docs.rs/crate/whisper-rs/latest/features].
- whisper.cpp 1.8.3 reportedly gave a large speedup on integrated AMD and Intel GPUs via Vulkan; the PR tested only an AMD Ryzen 7 6800H (Radeon 680M), and the Intel iGPU device handling was merged Nov 2025 [SANNSYNLIG: Phoronix and search summaries, https://phoronix.com/news/whisper-cpp-1.8.3-12x-perf, not opened]. Official Windows release binaries have no Vulkan build; if the GPU backend fails to initialise it silently falls back to CPU [SANNSYNLIG].
- NB-Whisper (NbAiLab): Apache-2.0, sizes tiny to large, ggml `f16` and `q5_0` files; the card calls tiny/base/small CPU-optimised and recommends a GPU for medium and large [DOK https://huggingface.co/NbAiLab/nb-whisper-large]. No WER on the card.
- CPU speed: the only benchmark found was a 2010 i5-460M (no AVX), where large-v3-turbo q4_0 ran at RTF 0.077 (audio seconds per wall second; 13x slower than real time) [DOK https://github.com/ggml-org/whisper.cpp/discussions/3752]. Useless as a proxy for a 2024 municipal laptop. [IKKE FUNNET: søkte etter «whisper.cpp large-v3-turbo CPU real-time factor modern Intel laptop»]

**Recommendation.** Ship two Windows builds of the same `whisper-rs`, selected at build time and not at run time, because the features link different ggml backends:
1. Default MSI: `vulkan` feature (runs on Intel/AMD/NVIDIA iGPU and dGPU, no CUDA toolkit to redistribute) with automatic CPU fallback.
2. CPU-only fallback (no GPU feature, optionally `openblas`) for locked-down VDI/old hardware.
Skip `cuda` in v1: it needs the CUDA runtime redistributed (large installer) and only helps NVIDIA machines. Whisper models stay a download, not in the MSI.

**Product consequence.** On a CPU-only laptop, large-class models will not be real time; plan on `small`/`medium` NB-Whisper for live use and on "Transcribe manually" (#146; replay after the meeting) for large models. This feature already exists (`sessions::defer_transcription`), so Windows may default to it when no GPU is detected. This is the cheapest honest answer to k03 and should be tested before the tender states any speed.

## 4. Notifications, audio encoding, key store (k04)
### 4.1 Key store
- macOS: `keychain.rs` sets a process-wide `keyring_core` default store in `STORE`: `apple_native_keyring_store::keychain::Store` on macOS, and **`keyring_core::mock::Store` (in memory) on every other OS**. Shipping Windows as is would silently lose every API key and the cloud session on restart. This is the single most dangerous default in the port.
- Windows: `windows-native-keyring-store` 1.1.0, MIT OR Apache-2.0, updated 2026-05-24, backed by Windows Credential Manager, built for keyring-core [DOK https://crates.io/api/v1/crates/windows-native-keyring-store ; https://github.com/open-source-cooperative/windows-native-keyring-store]. One `cfg(windows)` arm in `STORE` plus a `[target.'cfg(windows)'.dependencies]` row. Effort S.
- Size limit (checked 2026-12-01 in the store's 1.1.0 source): an entry's blob is at most `CRED_MAX_CREDENTIAL_BLOB_SIZE`, 2560 bytes, and the store writes the secret as UTF-16LE with no terminator, so 1280 UTF-16 units; above that it returns `Error::TooLong`. Only `webhook_config` can reach it (the user types the URL and header values, and one Entra bearer token is 1.5–2.5 KB); `copilot_credentials` (~250 characters), `cloud_credentials` (~350–500) and API keys stay well under. `keychain.rs` splits anything over 1200 units into parts, and `credential_manager_keeps_a_secret_over_its_entry_limit` checks both the limit and the split against the real store in the Windows build.
- Citrix/roaming profiles: Credential Manager is per-user and per-machine unless profiles roam. The store saves with `Enterprise` persistence, so Humla's entries do roam where profiles do; a thin-recorder design avoids the question.

### 4.2 Notifications
- macOS: `notifications/` (`install`, `notify`, `dismiss`, `Action`, `Response::from_click`, `route`, `permission.rs`) via `objc2-user-notifications`; actions (buttons) and click routing exist; app-bundle and authorisation routing.
- `tauri-plugin-notification` is already a dependency. On Windows it "only works for installed apps" (dev shows the PowerShell name/icon), and the Actions API (buttons, inputs) is mobile-only [DOK https://v2.tauri.app/plugin/notification/]. Click handling on desktop is undocumented there.
- So on Windows: plain toasts through the plugin, no buttons. Anything that relies on a button (e.g. "Stop recording" from a toast) needs another route: the tray menu and in-app UI already exist. If buttons are required, `notify-rust`/WinRT toast XML is the fallback [not researched]. Effort S for plain toasts, M for buttons.
- No notification permission model on Windows like macOS's; `permission.rs` becomes a stub reporting "granted" (Focus Assist may still suppress toasts).

### 4.3 AAC/M4A playback encoding
- macOS: `afconvert` (`commands/export.rs`, `commands/playback.rs`), AAC 32 kbps from a 16 kHz mix.
- Windows has no `afconvert`. The Media Foundation AAC encoder (LC profile, `CLSID_AACMFTEncoder`, in `Mfaacenc.dll`) accepts only 16-bit PCM at **44.1 or 48 kHz**, mono or stereo, and its documented output rates are **12000, 16000, 20000 or 24000 bytes/s (96-192 kbps)**; HE-AAC profile levels are listed but no lower bitrate is documented [DOK https://learn.microsoft.com/en-us/windows/win32/medfound/aac-encoder, updated 2024-07-03]. That is about 3x the 32 kbps Humla writes today (an hour is ~43 MB at 96 kbps vs ~14 MB) and needs resampling 16 -> 48 kHz first.
- Options: (a) MF AAC at 96 kbps via the `windows` crate (no extra licence; larger files); (b) Opus in an Ogg/WebM container via a bundled encoder (small, royalty-free; WebView2 plays it, but it is no longer `.m4a`, so `sessions::playback_file`, the `playback_m4a` sync field and the humla-cloud `SESSIONS-CONTRACT.md` need a new asset type); (c) bundle FFmpeg or fdk-aac (patent/licence review needed). [Crate versions and licences for (b) and (c) not researched.]
- Recommendation: (a) for v1, since it keeps `.m4a` and the sync contract unchanged; revisit size later. Effort S-M. `keep_audio` stays the gate; nothing here changes it.
- Also `afconvert` is called from `export.rs` for "Export audio" and decoding on import goes through AVFoundation in the sidecar: Windows import of mp3/m4a needs a decoder (Media Foundation source reader, or `symphonia`, not researched). Effort M.
## 5. Managed policy (Group Policy)
- macOS: `org_policy.rs`. `read_forced()` / `read_forced_in(domain)` (~l.691-740) read the managed profile through `CFPreferencesCopyAppValue` + `CFPreferencesAppValueIsForced` and return `BTreeMap<String, ManagedValue>` for five keys: `local_only`, `telemetry_off`, `audio_forbidden`, `policy_reason`, `server_url` (`MANAGED_KEYS`). Everything above that map (`parse_managed`, `Managed`, `Layer`, `effective_for_with`, the audio sweep) is platform-neutral. Off macOS `read_forced` is already a `cfg(not(target_os="macos"))` stub returning empty (l.695). `MANAGED_SOURCE` is the string "This Mac's configuration" and needs a Windows wording.
- Windows counterpart: an ADMX template (`.admx` + `.adml`) whose policies write registry values; Group Policy's Administrative Templates client extension writes them to the registry, and Intune can ingest the same ADMX through the Policy CSP, so one template serves both GPO and Intune [DOK https://learn.microsoft.com/en-us/windows/client-management/understanding-admx-backed-policies, 2025-08-04]. Convention: `HKLM\SOFTWARE\Policies\<Vendor>\<App>` (the page's examples use `SOFTWARE\Policies\Microsoft\...`); a vendor key name for Screenpartner/Humla is a decision [IKKE FUNNET: official rule for third-party key names].
- Reading: `winreg` 0.56.0, MIT, updated 2026-03-14 [DOK https://crates.io/api/v1/crates/winreg], or the `windows-registry` crate (not researched). Read HKLM first (a user cannot write it) and ignore HKCU, mirroring "forced" semantics: HKCU\Software\Policies is writable by the user only if policy allows, so reading only HKLM is the safe equivalent of `CFPreferencesAppValueIsForced`.
- Work: implement `read_forced` for Windows (~60 lines), write the ADMX/ADML (English + nb-NO), ship them next to the MSI, add a test mirroring the macOS write/read test at l.1523. Effort S-M. It maps one to one, with the five keys becoming REG_DWORD (flags) and REG_SZ (reason, server_url). `server_url` matters for Rana: it points the app at the municipality's own server.
## 6. Packaging, signing, updater (k05)
**macOS today.** `scripts/build-dmg.sh` (Developer ID, hardened runtime, notarisation via `.env.notarise`), `pnpm release` (build, notarise, staple, sign updater payload, tag, GitHub release), `tauri-plugin-updater` with a minisign-style key (`plugins.updater.pubkey`; never change once shipped). `externalBin` sidecars are signed individually.

**MSI.** Tauri 2 builds MSI with WiX Toolset v3; MSI "can only be created on Windows" (NSIS can be cross-compiled but is "not tested as much"); default language is en-US, with `wix.language` taking one locale, an array (one MSI per language) or custom strings; custom `.wxs` fragments via `fragmentPaths`/`componentRefs`; the optional VBSCRIPT Windows feature must be enabled for the build; WebView2 modes `downloadBootstrapper` (default), `embedBootstrapper`, `offlineInstaller` (+127 MB), `fixedRuntime` (+180 MB) [DOK https://v2.tauri.app/distribute/windows-installer/]. The page does not describe per-machine MSI behaviour, silent-install switches or upgrade codes: [IKKE FUNNET]. For a municipality without internet-fetch rights on workstations use `offlineInstaller` or `fixedRuntime`. Hence a Windows CI runner (or a Windows build machine) is required; the current macOS-only release pipeline cannot produce it. Ship the ADMX files and the sidecar(s) in the same MSI via a WiX fragment. Effort M.

**Signing.** Tauri supports a custom `signCommand`, OV thumbprint signing (only for OV certificates bought before 2023-06-01), Azure Key Vault via `relic`, and Azure Artifact Signing (formerly Trusted Signing) via `artifact-signing-cli` [DOK https://v2.tauri.app/distribute/sign/windows/]. Since 2024 EV certificates no longer give instant SmartScreen reputation; EV and OV build it alike, and signing every release with the same certificate helps (same page). Artifact Signing: Basic plan reported at USD 9.99/month for 5,000 signatures, needs a paid Azure subscription, identity validation cannot be expedited, GA in "USA, Canada and Europe" but I found nothing naming Norway [SANNSYNLIG: search summaries of Microsoft pages, not opened]. A municipality's application-control policy (AppLocker/WDAC) usually allow-lists by publisher, so a stable signing identity matters more than SmartScreen. Check with Rana which publisher rule they use.

**Updater.** Windows updater reuses the `.msi` and `.exe` plus `.sig` files; signing is mandatory; `installMode` `passive` (default), `basicUi`, `quiet`; the installer "cannot request admin privileges by itself", so `quiet` works only for user-wide installs or an already-elevated app; the app exits when the install step runs [DOK https://v2.tauri.app/plugin/updater/]. Consequence: a per-machine MSI deployed by SCCM/Intune will not self-update under a standard user. Recommended: ship a policy value (`updates = managed`) that disables the in-app updater when installed per-machine, so the municipality's tooling owns updates. Needs a new field in `org_policy` keys (S). Release script: add a Windows job producing MSI + `.sig` + updater JSON (latest.json platforms `windows-x86_64`); the `pnpm release` script currently resolves macOS artifacts only (M).

**Deep links and single instance.** `humla://` on Windows: the OS passes the link as a command-line argument to a new process; use `tauri-plugin-single-instance` (register it first) with its `deep-link` feature; registration happens at install, and in dev needs `register_all()`; validate the URL shape [DOK https://v2.tauri.app/plugin/deep-linking/]. The plugin is already a dependency (`tauri-plugin-deep-link ~2.6`); `tauri-plugin-single-instance` is not in `Cargo.toml` today. Effort S.

**Other macOS-only bits found by grep** (`cfg(target_os = "macos")`): `menubar.rs` (3 sites: menu-bar mode, tray, activation policy), `lib.rs:572`, `commands/export.rs:476` and `commands/playback.rs:126` (afconvert), `keychain.rs`, `org_policy.rs`, `notifications/`. Tauri features `macos-private-api` and the Carbon-based global hotkey comment: `tauri-plugin-global-shortcut` is cross-platform. `libc` and `setsid` use in `commands/capture.rs` (Unix) needs a Windows job-object or `CREATE_NEW_PROCESS_GROUP` equivalent [not audited line by line]. `tauri-plugin-autostart` is cross-platform.

## 7. Citrix (o01)
**Facts**
- Citrix redirects the client's microphone to the session (setting "Client microphone redirection", default Allowed); user devices prompt before a server the user does not trust uses the microphone; audio over UDP is Windows-VDA only [DOK https://docs.citrix.com/en-us/citrix-virtual-apps-desktops/multimedia/audio.html, via search snippet].
- WASAPI loopback captures the render endpoint on the machine where it runs; Remote Desktop-style audio redirection creates devices that appear only inside that session [DOK Microsoft loopback page, above]. Inside a Citrix session, a loopback capture would therefore see only what apps in the session render to the session's (redirected) device.
- Teams in classic HDX optimisation decodes and renders media on the endpoint (HdxRtcEngine.exe in the Workspace app); the VDA exchanges only control traffic. Only when optimisation fails does server-side rendering happen. Microsoft deprecates WebRTC-based HDX optimisation: end of support 2026-10-01, end of availability 2027-04-01; the replacement ("New VDI solution for Teams", SlimCore) also keeps media on the endpoint [DOK https://docs.citrix.com/en-us/citrix-virtual-apps-desktops/multimedia/opt-ms-teams.html, via search snippet].

**Conclusion.** In an optimised Citrix session the call's far-end audio never touches the server's audio stack, so server-side loopback records silence for the other participants. Microphone-only capture works through redirection, at redirected-audio quality. Running the full Humla app in the session therefore gives you one stream at best. Humla's value (two streams, diarization of "who said what") needs the recorder on the endpoint.

**Thin recorder (o01).** A small signed Windows app on the physical PC (`audio-capture-win` plus a tray UI, no editor, no local models) records mic + loopback as two streams and streams chunks to the municipality's server, where transcription, diarization and summary run (the existing humla-cloud server, or a self-hosted equivalent). The Citrix-hosted Humla (or the browser) shows the result. This reuses slice 1 (capture) and the `server_url` policy key, and needs a server-side batch pipeline that does not exist: humla-cloud today syncs notes, it does not transcribe audio. That is the large item (L) and an architecture decision, not a port task. A reasonable first claim in the tender: "recording on the endpoint; Citrix-hosted use is supported as a viewer only".

## 8. Risks and unknowns, with spikes
| # | Risk | Spike (1-3 days each) |
|---|---|---|
| R1 | Diarization quality and CPU time on Windows (no Nemotron port found; community-1 class collapses on Auto) | Run sherpa-onnx (pyannote-3.0 + 3D-Speaker) and NeMo-Speech.cpp Nemotron 3 on the same 3 Norwegian meeting recordings on a 4-core i5 / 16 GB laptop; record wall time per hour, speaker count vs truth |
| R2 | Local Whisper too slow without GPU; Vulkan on Intel iGPU unproven | Build whisper-rs `vulkan` and CPU builds; run `nb-whisper-small/medium/large-q5` on a 30-min Norwegian file on 2-3 real municipal-class laptops; log RTF and whether the GPU device was selected |
| R3 | Capture edge cases: Bluetooth profile switches, device unplug, silent loopback, sample-rate changes, sys/mic start offset | `wasapi`-crate prototype recording 1 h with deliberate device changes; compare mic/sys offset with the Mac's 296 ms figure using `echo-probe` |
| R4 | Unix assumptions outside `cfg` gates (signals, `setsid`, `libc` dep, `copilot/cli.rs` `codesign`/symlink/`PermissionsExt`, `open` in `assets.rs`/`permissions.rs`, `id -F` in `chat.rs:1668`, `/Library/Application Support` model path in `local_whisper.rs:549`, `menubar.rs` bundle paths, `humla-mcp` bundle path) | `cargo check --target x86_64-pc-windows-msvc` on a Windows runner as slice 0; the compile errors are the work list |
| R5 | In-memory keychain on non-macOS silently drops secrets | Landed: Credential Manager store, secrets over 1280 UTF-16 units split into parts, tested against the real store in the Windows build. Still to see: a restart on real hardware |
| R6 | Signing identity for a Norwegian company (Artifact Signing eligibility, OV/EV alternative), AppLocker/WDAC publisher rules at Rana | Ask Rana which rule they use; open an Artifact Signing validation early because it cannot be expedited |
| R7 | Citrix: Rana's actual topology (published desktop vs app, Teams optimisation mode, endpoint OS) | Questionnaire to Rana IT; no code |
| R8 | MSI behaviour: per-machine install, upgrade, nb-NO UI, offline WebView2 | Build an MSI on a Windows runner, install silently with `msiexec /qn` on a clean VM, upgrade, uninstall |
| R9 | Toast click/buttons unavailable via the plugin | Try plugin toasts in an installed MSI; decide whether buttons are required |

## 9. Sequenced plan
Effort: S = under a week, M = 1-3 weeks, L = a month or more, for one developer.

| Slice | Content | Effort | Depends on | Parallel with Mac work? |
|---|---|---|---|---|
| 0 | Windows CI runner, `cargo check`/`tauri build` on Windows, gate `libc`/Unix code behind `cfg`, Windows spawn + control channel (replace signals) | M | none | Mostly; the control-channel change touches `commands/capture.rs`, so sequence it against Mac capture work |
| 1 | Credential Manager store (4.1), Windows `read_forced` + ADMX (5), deep link + single instance | S-M | 0 | Yes: separate files, `cfg(windows)` arms |
| 2 | `audio-capture-win` sidecar (k01): WASAPI mic + loopback, VAD chunker, full WAVs, same JSON events, device changes | L | 0 | Yes, a new crate; share the chunker and test vectors |
| 3 | Whisper on Windows (k03): `vulkan` and CPU builds, model paths, default to deferred transcription without GPU | M | 0 | Yes |
| 4 | Diarization (k02): spike R1, then a `sherpa` engine behind `diarize::Engine` (+ `diarizeEngine.ts` mirror and tests) | M-L | 0, 2 for real test audio | Partly: touches the mirrored Rust/TS lists |
| 5 | AAC via Media Foundation, import decoding, plain toasts (k04) | M | 0 | Yes |
| 6 | MSI + signing + Windows release job + updater policy (k05) | M | 0; 1 for ADMX; signing validation started early | Yes: release script work, keep the Mac path unchanged |
| 7 | Thin recorder + server pipeline (o01) | L | 2, a server-side decision | Yes, but it is a product, not a port |

**Recommended order.** 0, then 1 and the spikes R1/R2 in parallel, then 2, 3, 5, then 4 and 6, and 7 last. Start the code-signing validation and the Rana Citrix questionnaire on day one, because they have calendar delays that code does not. Slice 0 plus R4 gives the honest size of the port within the first week.

## 10. Decisions for the owner

Answered 2026-11-18:
1. Diarization: a community-1-class first release (sherpa-onnx) is acceptable.
2. Whisper: Vulkan build with CPU fallback.
3. Playback format: Opus, with a sync-contract change. Opus playback in the macOS webview and the existing `playback_m4a` takes need a check before the contract changes.
4. Signing: the strongest option available (Azure Artifact Signing if Screenpartner qualifies, otherwise an EV/OV certificate).
5. Updates: the in-app updater stays on for per-machine installs; a Group Policy switch lets IT turn it off.
6. Citrix: the thin recorder waits; not in this round.
7. Toasts: buttons, matching the Mac notifications.
8. Sidecar language: Rust.

The questions as asked:
1. Windows diarization target: accept a "community-1 class" first release (sherpa-onnx) or hold the tender claim until Nemotron 3 runs on Windows (R1)?
2. Whisper default on Windows: Vulkan build with CPU fallback, and deferred transcription as the default without GPU, or promise live transcription only on GPU machines?
3. Playback format: MF AAC at 96 kbps (keeps `.m4a`, files ~3x larger) or a new format (Opus) with a sync-contract change?
4. Signing: Azure Artifact Signing (if Screenpartner qualifies) or an OV/EV certificate from a CA; which publisher name goes in the certificate and the ADMX key?
5. Updates: in-app updater on, or off by policy when installed per-machine (recommended for municipal rollout)?
6. Citrix: is the thin recorder in the tender scope, and who owns the server-side pipeline (humla-cloud extension or the municipality's server)?
7. Toast buttons: required, or are plain toasts enough?
8. Sidecar language: Rust (recommended, shares the chunker) or C++?

## Hull og usikkerhet
- [IKKE FUNNET] Any CPU timing for diarization of a one-hour meeting on a modern laptop; any whisper.cpp large-class RTF on a modern Intel laptop (only a 2010 i5-460M result).
- [IKKE FUNNET] Whether Nemotron 3 Diarization has an ONNX export, and a confirmed Windows build of NeMo-Speech.cpp (search summaries only). Licence of the Nemotron 3 weights: the model card says OpenMDW-1.1, other sources say evaluation-only for the preview.
- [IKKE FUNNET] MSI per-machine/silent-install/upgrade-code behaviour in Tauri docs; Artifact Signing eligibility for a Norwegian company; Citrix pages were read only as search snippets.
- Not researched: Opus/FFmpeg/fdk-aac crate versions and licences; `symphonia` or Media Foundation for import decoding; `rubato`; `notify-rust`; `windows-registry`; process-loopback minimum Windows build; WebView2 behaviour in Citrix.
- Source dates: Microsoft loopback page 2025-04-16, AAC encoder page 2024-07-03 (old but the API is stable); `sherpa-rs` last release 2025-10-05. Crate versions are as of crates.io on 2026-11-18.
- Grep results for `cfg(target_os = "macos")` were complete for `src-tauri/src`; the unconditional Unix calls in R4 were found with one pattern search and the list may not be exhaustive (the `crates/` workspace members and `echo-probe` were not scanned).
- Not read: `speaker-diarize` and `audio-capture` sources in full; the chunk-event JSON contract was inferred from `CLAUDE.md` and greps.

## Anbefaling
Treat Windows as a real project with a Mac-independent core (slices 0-3, 5, 6) and one genuine research risk (diarization quality, R1). Do slice 0 and the R1/R2 spikes first: together they cost roughly two weeks and tell you whether the tender can say "supported" for k02 and k03, or must say "supported with limits". Do not promise Nemotron-level speaker separation or live large-model transcription on CPU-only laptops. Answer o01 as a separate, later product (thin recorder plus server), not as a variant of the desktop port.

