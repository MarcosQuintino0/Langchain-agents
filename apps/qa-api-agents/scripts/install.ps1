[CmdletBinding()]
param(
    [switch]$UpdateLock
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

& (Join-Path $PSScriptRoot "setup.ps1") -UpdateLock:$UpdateLock
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
