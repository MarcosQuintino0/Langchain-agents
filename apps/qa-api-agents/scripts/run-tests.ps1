[CmdletBinding()]
param(
    [switch]$Coverage
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$UvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $UvCommand) {
    throw "uv nao foi encontrado no PATH. Execute scripts/install.ps1 primeiro."
}

Push-Location -LiteralPath $ProjectRoot
try {
    & $UvCommand.Source run ruff format --check .
    if ($LASTEXITCODE -ne 0) { throw "ruff format falhou." }
    & $UvCommand.Source run ruff check .
    if ($LASTEXITCODE -ne 0) { throw "ruff check falhou." }
    & $UvCommand.Source run mypy src
    if ($LASTEXITCODE -ne 0) { throw "mypy falhou." }

    $PytestArguments = @("run", "pytest")
    if ($Coverage) {
        $PytestArguments += @("--cov=qa_agents", "--cov-report=term-missing")
    }
    & $UvCommand.Source @PytestArguments
    if ($LASTEXITCODE -ne 0) { throw "pytest falhou." }
}
finally {
    Pop-Location
}
