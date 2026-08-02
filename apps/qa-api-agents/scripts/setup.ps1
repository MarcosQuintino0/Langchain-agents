[CmdletBinding()]
param(
    [switch]$UpdateLock
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$UvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $UvCommand) {
    throw "uv nao foi encontrado no PATH. Instale-o por um canal oficial/aprovado e abra um novo shell."
}

Push-Location -LiteralPath $ProjectRoot
try {
    $SyncArguments = @("sync", "--all-groups")
    if (-not $UpdateLock) {
        $SyncArguments += "--frozen"
    }

    Write-Host "Sincronizando o ambiente em $ProjectRoot"
    & $UvCommand.Source @SyncArguments
    if ($LASTEXITCODE -ne 0) {
        throw "uv sync falhou com exit code $LASTEXITCODE."
    }

    & $UvCommand.Source run python --version
    if ($LASTEXITCODE -ne 0) {
        throw "O Python do ambiente nao pode ser executado."
    }

    & $UvCommand.Source lock --check
    if ($LASTEXITCODE -ne 0) {
        throw "uv.lock nao corresponde ao pyproject.toml."
    }

    Write-Host "Setup concluido. Proximo passo: .\scripts\doctor.ps1"
}
finally {
    Pop-Location
}
