#!/usr/bin/env python3
"""Echo left in the mic's words: raw, live-cancelled and offline-cancelled.

For each take directory (mic.wav + sys.wav, as recordings/<note>/<take>/ holds
them with "Keep audio" on), this runs `echo-probe live` and `echo-probe cancel`,
transcribes the system stream and the three mics with whisper-cli in 30 s
pieces (one word per segment; use Silero VAD), and counts:

- echo words: mic words found in the system stream's transcript, as the same
  word within 2 s once the lag is taken off (and, stricter, as the same two
  consecutive words);
- (the live run is seeded with the capture's start offset when Humla's
  diagnostics hold the take's capture-<take>.json, as the app would be)
- near-end words kept: of the raw mic's words that are not echo, the share the
  cleaned mic still has within 1 s. No reference transcript exists, so this
  stands in for "the user's own words survived".

Writes the WAVs, transcripts and a summary.json under --out (never inside
Humla's data directory) and prints one row per take and mic.

  python3 live_echo_eval.py TAKE_DIR [TAKE_DIR ...] --model ggml-....bin
      [--whisper whisper-cli] [--echo-probe PATH] [--vad-model ggml-silero-....bin]
      [--lang en] [--chunk-s 30] [--out DIR]
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
import wave
from pathlib import Path

APP_DATA = Path.home() / "Library" / "Application Support" / "no.humla.app"
ECHO_WINDOW_MS = 2000
KEEP_WINDOW_MS = 1000


def run(cmd):
    started = time.monotonic()
    done = subprocess.run(cmd, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"failed: {' '.join(map(str, cmd))}\n{done.stderr[-2000:]}")
    return done.stdout, time.monotonic() - started


def words(path):
    """[(ms, word)] from whisper-cli's JSON with one word per segment."""
    data = json.loads(Path(path).read_text(encoding="utf-8", errors="replace"))
    out = []
    for seg in data.get("transcription", []):
        for w in re.findall(r"[\w']+", seg.get("text", "").lower()):
            out.append(((seg["offsets"]["from"] + seg["offsets"]["to"]) / 2, w))
    return out


def transcribe(args, wav, prefix):
    """Words of `wav`, transcribed in --chunk-s pieces as Humla transcribes in
    chunks: whole-file whisper-cli loops on a cleaned mic's long silences, or
    with VAD drops long stretches of speech."""
    cmd = [args.whisper, "-m", args.model, "-ml", "1", "-sow", "-np", "-l", args.lang]
    if args.vad_model:
        cmd += ["--vad", "--vad-model", args.vad_model]
    out, took = [], 0.0
    with wave.open(str(wav), "rb") as src:
        rate, width, channels = src.getframerate(), src.getsampwidth(), src.getnchannels()
        per = int(args.chunk_s * rate)
        index = 0
        while True:
            frames = src.readframes(per)
            if not frames:
                break
            piece = Path(f"{prefix}-{index:04d}.wav")
            with wave.open(str(piece), "wb") as dst:
                dst.setnchannels(channels)
                dst.setsampwidth(width)
                dst.setframerate(rate)
                dst.writeframes(frames)
            _, t = run(cmd + ["-f", str(piece), "-oj", "-of", str(piece.with_suffix(""))])
            took += t
            offset = index * args.chunk_s * 1000
            out += [(ms + offset, w) for ms, w in words(piece.with_suffix(".json"))]
            piece.unlink()
            index += 1
    Path(f"{prefix}.json").write_text(json.dumps([[ms, w] for ms, w in out]))
    return out, took


def index_by_word(ws):
    by = {}
    for ms, w in ws:
        by.setdefault(w, []).append(ms)
    return by


def is_echo(ms, w, sys_by, lag_ms):
    return any(abs(ms - lag_ms - t) <= ECHO_WINDOW_MS for t in sys_by.get(w, ()))


def echo_flags(mic, sys_by, lag_ms):
    return [is_echo(ms, w, sys_by, lag_ms) for ms, w in mic]


def bigram_echo(mic, sys_words, lag_ms):
    """Mic words inside a pair of consecutive words the system stream also has
    in that order, within the window."""
    pairs = {}
    for (t, a), (_, b) in zip(sys_words, sys_words[1:]):
        pairs.setdefault((a, b), []).append(t)
    flags = [False] * len(mic)
    for i in range(len(mic) - 1):
        (t, a), (_, b) = mic[i], mic[i + 1]
        if any(abs(t - lag_ms - s) <= ECHO_WINDOW_MS for s in pairs.get((a, b), ())):
            flags[i] = flags[i + 1] = True
    return sum(flags)


def kept(near, cleaned_by):
    if not near:
        return None
    hit = sum(1 for ms, w in near if any(abs(ms - t) <= KEEP_WINDOW_MS for t in cleaned_by.get(w, ())))
    return hit / len(near)


def lag_of(report_path):
    try:
        report = json.loads(Path(report_path).read_text())
    except (OSError, ValueError):
        return 0.0
    changes = report.get("changes") or []
    return changes[-1]["lag_ms"] if changes else 0.0


def evaluate(args, take):
    take = Path(take).resolve()
    out = Path(args.out).resolve() / take.name
    if APP_DATA in out.parents or out == APP_DATA:
        sys.exit("--out is inside Humla's data directory; audio there is governed by keep_audio")
    out.mkdir(parents=True, exist_ok=True)
    mic, sysw = take / "mic.wav", take / "sys.wav"
    if not (mic.exists() and sysw.exists()):
        print(f"skip {take}: needs mic.wav and sys.wav", file=sys.stderr)
        return None
    live_cmd = [args.echo_probe, "live", mic, sysw, "--out", out / "mic-live.wav", "--report", out / "live.json"]
    # The app knows the capture's start offset when recording starts, and seeds the lag with it.
    timing = APP_DATA / "diagnostics" / take.parent.name / f"capture-{take.name}.json"
    if timing.exists() and not args.no_seed:
        live_cmd += ["--timing", timing]
    live_out, live_s = run(live_cmd)
    off_out, off_s = run([args.echo_probe, "cancel", mic, sysw, "--out", out / "mic-offline.wav",
                          "--report", out / "offline.json"])
    (out / "live.txt").write_text(live_out)
    (out / "offline.txt").write_text(off_out)
    lag = lag_of(out / "live.json")

    sys_words, _ = transcribe(args, sysw, out / "sys")
    sys_by = index_by_word(sys_words)
    rows = {}
    raw = None
    for name, wav in (("raw", mic), ("live", out / "mic-live.wav"), ("offline", out / "mic-offline.wav")):
        ws, took = transcribe(args, wav, out / f"mic-{name}")
        flags = echo_flags(ws, sys_by, lag)
        if name == "raw":
            raw = [w for w, f in zip(ws, flags) if not f]
        rows[name] = {
            "words": len(ws),
            "echo_words": sum(flags),
            "echo_bigram_words": bigram_echo(ws, sys_words, lag),
            "near_kept": None if name == "raw" else kept(raw, index_by_word(ws)),
            "whisper_s": round(took, 1),
        }
    live_report = json.loads((out / "live.json").read_text())
    summary = {
        "take": take.name,
        "lag_ms": lag,
        "lag_found_at_s": live_report.get("locked_at_s"),
        "sys_words": len(sys_words),
        "live_cancel_s": round(live_s, 1),
        "offline_cancel_s": round(off_s, 1),
        "live_processing_ms": {"search": live_report.get("search_ms"), "cancel": live_report.get("cancel_ms")},
        "mics": rows,
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    return summary


def pct(v):
    return "—" if v is None else f"{v * 100:.0f}%"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("takes", nargs="+")
    ap.add_argument("--model", required=True)
    ap.add_argument("--whisper", default="whisper-cli")
    ap.add_argument("--echo-probe", default=str(Path(__file__).resolve().parents[3] / "target" / "release" / "echo-probe"))
    ap.add_argument("--vad-model")
    ap.add_argument("--lang", default="auto", help="pass it: auto-detection on a cleaned mic is unreliable")
    ap.add_argument("--chunk-s", type=float, default=30.0, help="seconds per whisper-cli call")
    ap.add_argument("--out", default="echo-eval")
    ap.add_argument("--no-seed", action="store_true", help="don't seed the live lag from the capture timing")
    args = ap.parse_args()
    if not os.path.exists(args.echo_probe):
        sys.exit(f"no echo-probe at {args.echo_probe}: cargo build --release -p echo-probe (from src-tauri/)")

    results = [r for r in (evaluate(args, t) for t in args.takes) if r]
    print(f"{'take':<40} {'mic':<8} {'words':>6} {'echo':>6} {'echo2':>6} {'kept':>6} {'whisper':>8}")
    for r in results:
        found = r["lag_found_at_s"]
        print(f"{r['take']:<40} lag {r['lag_ms']:+.1f} ms, found at "
              f"{'—' if found is None else f'{found:.1f} s'}, sys {r['sys_words']} words")
        for name, m in r["mics"].items():
            print(f"{'':<40} {name:<8} {m['words']:>6} {m['echo_words']:>6} {m['echo_bigram_words']:>6} "
                  f"{pct(m['near_kept']):>6} {m['whisper_s']:>7.1f}s")
    Path(args.out, "summary.json").write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
