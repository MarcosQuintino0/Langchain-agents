[CmdletBinding()]
param(
    [string]$Workspace,
    [switch]$Online
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$UvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $UvCommand) {
    throw "uv nao foi encontrado no PATH. Execute scripts/setup.ps1 apos instalar uv."
}

$DoctorArguments = @("run", "qa-agents", "doctor")
if ($Workspace) {
    if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) {
        throw "Workspace inexistente ou nao e diretorio: $Workspace"
    }
    $WorkspacePath = (Resolve-Path -LiteralPath $Workspace).Path
    $DoctorArguments += @("--workspace", $WorkspacePath)
}
if ($Online) {
    Write-Warning "--online fara uma chamada pequena a OpenRouter e podera consumir quota."
    $DoctorArguments += "--online"
}

Push-Location -LiteralPath $ProjectRoot
try {
    & $UvCommand.Source @DoctorArguments
    if ($LASTEXITCODE -ne 0) {
        throw "qa-agents doctor encontrou uma ou mais falhas."
    }
}
finally {
    Pop-Location
}
