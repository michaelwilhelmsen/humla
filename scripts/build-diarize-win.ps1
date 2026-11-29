# Builds the Windows speaker-diarize sidecar (speaker-diarize-win/) with MSVC and
# places it where Tauri's externalBin expects it. sherpa-onnx and onnxruntime are
# linked statically, so the exe is the only file that ships.
#
# The sherpa-onnx static library archive is fetched here and checked against a
# pinned SHA-256 before cargo sees it (SHERPA_ONNX_ARCHIVE_DIR), since the
# sherpa-onnx-sys build script downloads without a check. Bump SherpaVersion
# with the `sherpa-onnx` version in speaker-diarize-win/Cargo.toml.
$ErrorActionPreference = "Stop"

$Triple = "x86_64-pc-windows-msvc"
$SherpaVersion = "2.0.2"
$SherpaArchive = "sherpa-onnx-v$SherpaVersion-win-x64-static-MT-Release-lib.tar.bz2"
$SherpaSha256 = "60238c95f7a182f4ed160f2b33b38f67aacf747c4ded1a930fa67e3745466765"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Crate = Join-Path $Root "speaker-diarize-win"
$ArchiveDir = Join-Path $Crate "target\sherpa-archive"
$Archive = Join-Path $ArchiveDir $SherpaArchive

New-Item -ItemType Directory -Force -Path $ArchiveDir | Out-Null
if (-not (Test-Path $Archive)) {
  $Url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v$SherpaVersion/$SherpaArchive"
  Write-Host "build-diarize-win: fetching $Url"
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest -Uri $Url -OutFile "$Archive.part"
  Move-Item -Force "$Archive.part" $Archive
}
$Actual = (Get-FileHash -Algorithm SHA256 $Archive).Hash.ToLowerInvariant()
if ($Actual -ne $SherpaSha256) {
  Remove-Item -Force $Archive
  throw "build-diarize-win: $SherpaArchive has SHA-256 $Actual, expected $SherpaSha256"
}
$env:SHERPA_ONNX_ARCHIVE_DIR = $ArchiveDir

rustup target add $Triple
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

cargo build --release --locked --target $Triple --manifest-path (Join-Path $Crate "Cargo.toml")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$Out = Join-Path $Crate "target\$Triple\release"
$Binaries = Join-Path $Root "src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $Binaries | Out-Null
$Dest = Join-Path $Binaries "speaker-diarize-$Triple.exe"
Copy-Item -Force (Join-Path $Out "speaker-diarize.exe") $Dest

# A static build leaves no DLLs; any that appear must ship beside the exe.
$Dlls = Get-ChildItem -Path $Out -Filter *.dll -ErrorAction SilentlyContinue
foreach ($Dll in $Dlls) {
  Write-Warning "build-diarize-win: $($Dll.Name) is not linked statically; copying it beside the sidecar"
  Copy-Item -Force $Dll.FullName $Binaries
}

& $Dest status | Out-Null
if ($LASTEXITCODE -ne 0) { throw "build-diarize-win: $Dest status exited $LASTEXITCODE" }
Write-Host "build-diarize-win: wrote $Dest"
