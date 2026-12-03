# Humla on Windows

The plan and its decisions are in [research/windows-port.md](../research/windows-port.md). This page is what the code does.

## Sidecars

| macOS | Windows | Notes |
|---|---|---|
| `audio-capture/` (Swift) | `audio-capture-win/` (Rust, WASAPI) | Same CLI and JSON events; the Rust app can't tell them apart except for the control channel. |
| `speaker-diarize/` (Swift, FluidAudio) | `speaker-diarize-win/` (Rust, sherpa-onnx) | Community-1 class only; Nemotron 3 reports itself unavailable, so `engine_preference` falls back. |
| `humla-mcp` | `humla-mcp.exe` | Same crate; on Windows the bundle takes it as the app's own second binary, not from `binaries/`. |

`crate::sidecar` finds a sidecar (`find`, `exe_name`), starts it without a console window (`command`, `no_window`) and steers the live capture (`Control`):

- macOS: signals. SIGUSR1 pause, SIGUSR2 resume, SIGTERM stop, and `setsid` so TCC judges the sidecar's own binary.
- Windows: one line per command on stdin (`pause`, `resume`, `stop`); stdin closing means stop. Only the live capture reads stdin; import and replay ignore it.

The live echo canceller (#257) is the same `echo-live` crate on both, linked as Rust on Windows (`audio-capture-win/src/echo.rs`) and through its C ABI on macOS. It runs on a thread of its own, takes the mic and system blocks before they are chunked, and hands the mic's chunk writer the cleaned mic in whole VAD blocks; `mic-full.wav` stays raw. Both streams start at the same frame 0 (`Timeline`), so it is seeded at 0 ms where the Swift sidecar uses the start offset. Same switches as macOS: off for `--import`, `--sys-source none` and `--no-live-echo`, and `live echo: {…}` on stderr at stop.

## Platform pieces in the app

- **Secrets**: Windows Credential Manager (`windows-native-keyring-store`). An entry holds at most 2560 bytes of UTF-16 (1280 code units; the store returns `TooLong` above it), so `keychain::set` splits a secret over 1200 units into `<account>.part<gen>.<i>` entries and the account names the generation and part count. A missing part reads as an error, never as no secret, and a write or delete refuses when it can't read which parts the account points at. In practice only `webhook_config` gets that long.
- **Managed settings**: Group Policy under `HKLM` / `HKCU` `\SOFTWARE\Policies\Humla`, machine over user (`org_policy::read_forced`). Templates: `windows/policy/Humla.admx` + `en-US/Humla.adml`. `updates_off` (machine only) turns the updater off (`updates_allowed`).
- **Notifications**: WinRT toasts with buttons (`notifications/center_windows.rs`). No permission prompt and no taking a toast back.
- **Deep links and second launches**: `tauri-plugin-single-instance` hands them to the running app; the MSI registers `humla://`, a dev build registers it at start.
- **Playback audio**: WAV, since there is no AAC encoder. A Mac's `playback.m4a` plays in WebView2, and `crate::aac` decodes it for Save audio, trimming the encoder's priming from its iTunes gapless info or edit list.
- **Whisper**: CPU by default; `--features vulkan` builds whisper.cpp for Vulkan (needs the Vulkan SDK), falling back to the CPU where no device exists.
- **Copilot**: the `copilot-win32-x64` / `-arm64` npm package, checked against its pinned sha512 (there is no `codesign` check), or a CLI the user installed with npm.
- **App menu**: macOS only. The tray bee is gold, since Windows doesn't recolour it.

## Building

`tauri.windows.conf.json` overlays the macOS config: MSI target, `.ico`, no Metal resource, offline WebView2, and a fixed upgrade code. The workflow adds `scripts/sign-windows.ps1` as the sign command by absolute path (`HUMLA_WIN_SIGN` = `artifact` or `signtool`; unset leaves it unsigned); a local `tauri build` signs nothing.

`.github/workflows/windows.yml` builds everything on `windows-latest`. It runs only when started by hand, and GitHub offers a manual run only once the file is on the default branch.

The updater key stays on the release Mac and is not a GitHub secret, so the workflow's MSI has no `.sig`. To ship Windows in a release, push the release commit, run the workflow on it, then `HUMLA_WINDOWS_RUN=<run id> pnpm release`: the script checks the run is green and built that commit, downloads the MSI, signs it with the key from `.env.notarise`, uploads both and adds a `windows-x86_64` entry to `latest.json`.

Third-party licences the Windows build adds are in `THIRD_PARTY_NOTICES.md`, which the MSI installs.

On a Mac, `cargo check --target x86_64-pc-windows-gnu` (mingw-w64 from Homebrew) catches most compile errors without a Windows machine:

```bash
BINDGEN_EXTRA_CLANG_ARGS_x86_64_pc_windows_gnu="--target=x86_64-w64-mingw32 --sysroot=/opt/homebrew/opt/mingw-w64/toolchain-x86_64/x86_64-w64-mingw32" cargo check --target x86_64-pc-windows-gnu --all-targets
```

It needs empty `binaries/<name>-x86_64-pc-windows-gnu.exe` placeholders for `audio-capture` and `speaker-diarize`.
