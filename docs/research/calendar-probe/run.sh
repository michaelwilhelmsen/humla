#!/usr/bin/env bash
# The calendar probe for #289. Builds CalendarProbe.app, signs it the way
# Humla is signed, and runs it the way macOS sees a real app. README.md has
# the steps in order.
#
#   ./run.sh build [--no-entitlement] [--no-usage-key] [--dock]
#   ./run.sh status | request | scan [--days N] [--refresh] | watch [--secs N]
#   ./run.sh report FILE [--off-calendar N] [--weeks W]
#   ./run.sh settings
#   ./run.sh reset [VARIANT]
#
# A build with flags is a variant: an app, bundle id and Calendar grant of its
# own, named after the flags (dock, no-entitlement, no-usage-key, joined by
# "-"). Run one with VARIANT=<name>, e.g. VARIANT=no-entitlement ./run.sh request.
# Output goes to $PROBE_OUT, by default ~/calendar-probe.
#
# Written for the bash 3.2 macOS ships: no associative arrays, and no
# possibly empty "$@" or "${array[@]}" under `set -u`.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
OUT=${PROBE_OUT:-$HOME/calendar-probe}
VARIANT=${VARIANT:-}
BIN="$here/target/release/calendar-probe"
BASE_ID=no.humla.calendar-probe
NAME="Humla Calendar Probe"
SETTINGS_URL="x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars"

die() {
  echo "run.sh: $*" >&2
  exit 1
}

usage() {
  sed -n '6,10p' "$0" | sed 's/^# *//'
  echo "VARIANT=<name> runs a variant; PROBE_OUT=<dir> moves the output (now $OUT)."
}

app_path() {
  if [[ -n $1 ]]; then
    echo "$here/build/CalendarProbe-$1.app"
  else
    echo "$here/build/CalendarProbe.app"
  fi
}

bundle_id() {
  if [[ -n $1 ]]; then
    echo "$BASE_ID.$1"
  else
    echo "$BASE_ID"
  fi
}

# $PROBE_SIGN_IDENTITY; else the identity Humla's release uses, read from
# tauri.conf.json as scripts/dev-sign.sh reads it, when this Mac has it;
# else "-", ad hoc.
sign_identity() {
  if [[ -n ${PROBE_SIGN_IDENTITY:-} ]]; then
    echo "$PROBE_SIGN_IDENTITY"
    return
  fi
  local conf="$root/src-tauri/tauri.conf.json" id="" known
  if [[ -f $conf ]]; then
    id=$(sed -n 's/.*"signingIdentity"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$conf" | head -n 1)
  fi
  known=$(security find-identity -v -p codesigning 2>/dev/null || true)
  if [[ -n $id && $known == *"$id"* ]]; then
    echo "$id"
  else
    echo "-"
  fi
}

plist_head() {
  cat <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
EOF
}

cmd_build() {
  local entitlement=1 usage_key=1 dock=0 variant=""
  while [[ $# -gt 0 ]]; do
    case $1 in
      --no-entitlement) entitlement=0 ;;
      --no-usage-key) usage_key=0 ;;
      --dock) dock=1 ;;
      *) die "build takes --no-entitlement, --no-usage-key and --dock, not $1" ;;
    esac
    shift
  done
  if ((dock)); then variant="$variant-dock"; fi
  if ((!entitlement)); then variant="$variant-no-entitlement"; fi
  if ((!usage_key)); then variant="$variant-no-usage-key"; fi
  variant=${variant#-}

  [[ $(uname -s) == Darwin ]] || die "build needs macOS"
  (cd "$here" && cargo build --release)

  local app id name contents stamp entitlements identity
  app=$(app_path "$variant")
  id=$(bundle_id "$variant")
  name=$NAME
  if [[ -n $variant ]]; then name="$NAME ($variant)"; fi
  contents="$app/Contents"
  rm -rf "$app"
  mkdir -p "$contents/MacOS"
  cp "$BIN" "$contents/MacOS/calendar-probe"

  # A new build number every time makes every build a new signature, as an
  # update of the real app is: the "grant survives a rebuild" step needs it.
  stamp=$(date +%Y%m%d.%H%M%S)
  {
    plist_head
    cat <<EOF
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>calendar-probe</string>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>$stamp</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
EOF
    if ((!dock)); then
      echo "  <key>LSUIElement</key><true/>"
    fi
    if ((usage_key)); then
      echo "  <key>NSCalendarsFullAccessUsageDescription</key><string>The probe reads your events to test calendar access for Humla. Nothing leaves this Mac.</string>"
    fi
    echo "</dict>"
    echo "</plist>"
  } >"$contents/Info.plist"
  plutil -lint -s "$contents/Info.plist"

  entitlements="$here/build/entitlements-${variant:-main}.plist"
  {
    plist_head
    if ((entitlement)); then
      echo "  <key>com.apple.security.personal-information.calendars</key><true/>"
    fi
    echo "</dict>"
    echo "</plist>"
  } >"$entitlements"
  plutil -lint -s "$entitlements"

  identity=$(sign_identity)
  if [[ $identity == - ]]; then
    cat >&2 <<'EOF'

!!! No Developer ID identity on this Mac, so the probe is signed AD HOC.
!!! An ad-hoc signature is new with every build: macOS sees each rebuild as
!!! a new app, the "grant survives a rebuild" step can't pass, and nothing
!!! here says how the Developer ID-signed Humla behaves. Set
!!! PROBE_SIGN_IDENTITY to a codesigning identity to sign properly.

EOF
  fi
  codesign --force --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
  codesign --verify --strict "$app"

  local details flags requirement granted signer=$identity has_entitlement=no
  details=$(codesign -dv "$app" 2>&1 || true)
  flags=$(printf '%s\n' "$details" | sed -n 's/.*\(flags=[^ ]*\).*/\1/p' | head -n 1)
  requirement=$(codesign -d -r- "$app" 2>&1 | sed -n 's/^designated => //p' || true)
  granted=$(codesign -d --entitlements - "$app" 2>&1 || true)
  if [[ $identity == - ]]; then signer="ad hoc"; fi
  if [[ $granted == *personal-information.calendars* ]]; then has_entitlement=yes; fi
  echo
  echo "built ${app#"$here"/}, build $stamp"
  echo "  bundle id     $id"
  echo "  signed by     $signer"
  echo "  code flags    ${flags:-?} (runtime: the hardened runtime)"
  echo "  entitlement   com.apple.security.personal-information.calendars: $has_entitlement"
  echo "  usage key     NSCalendarsFullAccessUsageDescription: $( ((usage_key)) && echo yes || echo no)"
  echo "  Dock icon     $( ((dock)) && echo yes || echo "no (LSUIElement)")"
  echo "  designated    ${requirement:-?}"
  echo "                (naming the team lets a grant survive a rebuild; cdhash H\"…\" can't)"
  if [[ -n $variant ]]; then
    echo "run it with:    VARIANT=$variant ./run.sh request"
  fi
}

# `open --stderr` hands the app's stderr to a file, so a crash message isn't
# lost. `open` with no arguments prints its usage.
open_takes_stderr() {
  local help
  help=$(open 2>&1 || true)
  [[ $help == *--stderr* ]]
}

# What TCC itself logged about the probe since $1: why there was, or wasn't,
# a prompt. Best effort: `log show` is slow, and may hide or drop lines.
tcc_log() {
  local lines tilde="~"
  echo "--- TCC's log about the probe since $1 ---"
  lines=$(log show --start "$1" --style compact --info \
    --predicate 'subsystem == "com.apple.TCC" AND eventMessage CONTAINS[c] "calendar-probe"' \
    2>/dev/null | grep -v -e '^Timestamp' -e '^Filtering' || true)
  if [[ -n $lines ]]; then
    # The home folder as ~, so the lines paste without the account name.
    printf '%s\n' "${lines//"$HOME"/$tilde}"
  else
    echo "(nothing)"
  fi
}

# Every command but `report` runs inside the .app, started by Launch Services
# through `open`. Never run Contents/MacOS/calendar-probe from the shell: TCC
# asks on behalf of, and records the answer against, the "responsible
# process", and for anything started from a shell that is the terminal app
# (Terminal, iTerm, VS Code). The prompt would name the terminal, and the
# grant would be the terminal's, not the probe's. Started by `open`, the app is
# its own responsible process, as Humla is when it's opened from the Dock.
cmd_launch() {
  local app log stderr_file before=0 started status=0
  app=$(app_path "$VARIANT")
  [[ -d $app ]] || die "no ${app#"$here"/}: run ./run.sh build first${VARIANT:+, with the flags that make $VARIANT}"
  mkdir -p "$OUT"
  log="$OUT/probe.log"
  stderr_file="$OUT/stderr.txt"
  if [[ -f $log ]]; then before=$(wc -l <"$log"); fi
  : >"$stderr_file"
  started=$(date '+%Y-%m-%d %H:%M:%S')
  echo "running \`$*\` in ${app##*/}; what it says shows when it exits"
  if open_takes_stderr; then
    open -W -n --stderr "$stderr_file" "$app" --args "$@" --out "$OUT" || status=$?
  else
    open -W -n "$app" --args "$@" --out "$OUT" || status=$?
  fi
  if [[ -f $log ]]; then
    tail -n "+$((before + 1))" "$log"
  else
    echo "(no $log: the app didn't start, or couldn't write there)"
  fi
  if [[ -s $stderr_file ]]; then
    echo "--- the app's stderr ---"
    cat "$stderr_file"
  fi
  if [[ $1 == request ]]; then
    tcc_log "$started"
  fi
  if ((status)); then
    die "open exited with $status"
  fi
}

# `report` reads a file and touches no calendar, so it runs the binary
# directly.
cmd_report() {
  [[ $# -gt 0 ]] || die "report needs the labelled events.csv"
  (cd "$here" && cargo build --release --quiet)
  "$BIN" report "$@" --out "$OUT"
}

cmd_reset() {
  local variant=${1:-$VARIANT}
  tccutil reset Calendar "$(bundle_id "$variant")"
}

command=${1:-}
if [[ $# -gt 0 ]]; then shift; fi
for arg in ${1+"$@"}; do
  if [[ $arg == --out ]]; then
    die "set PROBE_OUT to choose the output folder (now $OUT)"
  fi
done
case $command in
  build) cmd_build ${1+"$@"} ;;
  status | request | scan | watch) cmd_launch "$command" ${1+"$@"} ;;
  report) cmd_report ${1+"$@"} ;;
  settings) open "$SETTINGS_URL" ;;
  reset) cmd_reset ${1+"$@"} ;;
  -h | --help | help)
    usage
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
