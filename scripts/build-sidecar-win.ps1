# Builds the Windows audio-capture sidecar (audio-capture-win/) with MSVC and
# places it where Tauri's externalBin expects it.
$ErrorActionPreference = "Stop"

$Triple = "x86_64-pc-windows-msvc"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Crate = Join-Path $Root "audio-capture-win"

rustup target add $Triple
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

cargo build --release --locked --target $Triple --manifest-path (Join-Path $Crate "Cargo.toml")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$Out = Join-Path $Crate "target\$Triple\release"
$Binaries = Join-Path $Root "src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $Binaries | Out-Null
$Dest = Join-Path $Binaries "audio-capture-$Triple.exe"
Copy-Item -Force (Join-Path $Out "audio-capture.exe") $Dest

& $Dest status | Out-Null
if ($LASTEXITCODE -ne 0) { throw "build-sidecar-win: $Dest status exited $LASTEXITCODE" }
Write-Host "build-sidecar-win: wrote $Dest"
