# Signs one file for the Windows bundle; Tauri calls it once per binary.
# HUMLA_WIN_SIGN selects the method: "artifact" (Azure Artifact Signing, with
# HUMLA_WIN_SIGN_ENDPOINT, _ACCOUNT, _PROFILE) or "signtool" (a certificate in
# the store, HUMLA_WIN_CERT_THUMBPRINT). Unset leaves the build unsigned.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = "Stop"

switch ($env:HUMLA_WIN_SIGN) {
  "artifact" {
    artifact-signing-cli -e $env:HUMLA_WIN_SIGN_ENDPOINT -a $env:HUMLA_WIN_SIGN_ACCOUNT `
      -c $env:HUMLA_WIN_SIGN_PROFILE -d "Humla" $File
  }
  "signtool" {
    signtool sign /sha1 $env:HUMLA_WIN_CERT_THUMBPRINT /fd sha256 `
      /tr http://timestamp.digicert.com /td sha256 /d "Humla" $File
  }
  default {
    Write-Host "sign-windows: HUMLA_WIN_SIGN not set, leaving $File unsigned"
    exit 0
  }
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
