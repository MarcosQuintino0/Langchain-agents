[CmdletBinding()]
param(
    [string]$Workspace,
    [string]$Backend,
    [string]$Cypress,
    [string]$Skills,
    [string]$Task,
    [string]$OfflineScript,
    [string]$RunId,

    [ValidateSet("C2", "C3")]
    [string]$Profile = "C2",

    [ValidateSet("balanced", "benchmark")]
    [string]$Mode = "balanced",

    [switch]$OnlineProbe,
    [switch]$FullExample,
    [switch]$AllowCypressExecution
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Invoke-UvChecked {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Arguments,
        [Parameter(Mandatory = $true)]
        [string]$Label
    )

    Write-Host "`n== $Label =="
    & $script:UvCommand.Source @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Label falhou com exit code $LASTEXITCODE."
    }
}

if ($OfflineScript -and -not $Workspace) {
    throw "-OfflineScript exige -Workspace."
}
if ($FullExample -and -not $OfflineScript) {
    throw "-FullExample exige -OfflineScript e -Workspace."
}
if ($FullExample -and -not $AllowCypressExecution) {
    throw "-FullExample executa Cypress; acrescente -AllowCypressExecution apos revisar a URL."
}
if ($Workspace) {
    if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) {
        throw "Workspace inexistente ou nao e diretorio: $Workspace"
    }
    $Workspace = (Resolve-Path -LiteralPath $Workspace).Path
}
if ($OfflineScript) {
    if (-not (Test-Path -LiteralPath $OfflineScript -PathType Leaf)) {
        throw "Offline script inexistente ou nao e arquivo: $OfflineScript"
    }
    $OfflineScript = (Resolve-Path -LiteralPath $OfflineScript).Path
}

$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$script:UvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $script:UvCommand) {
    throw "uv nao foi encontrado no PATH. Execute scripts/setup.ps1 primeiro."
}

Push-Location -LiteralPath $ProjectRoot
try {
    Invoke-UvChecked -Arguments @("sync", "--frozen", "--all-groups") -Label "Sync congelado"
    Invoke-UvChecked -Arguments @("run", "qa-agents", "--help") -Label "Smoke da CLI"
    Invoke-UvChecked -Arguments @("run", "ruff", "format", "--check", ".") -Label "Ruff format"
    Invoke-UvChecked -Arguments @("run", "ruff", "check", ".") -Label "Ruff lint"
    Invoke-UvChecked -Arguments @("run", "mypy", "src") -Label "Mypy"
    Invoke-UvChecked -Arguments @("run", "pytest") -Label "Pytest"
    Invoke-UvChecked -Arguments @(
        "run", "pytest", "--cov=qa_agents", "--cov-report=term-missing"
    ) -Label "Coverage"

    $DoctorArguments = @("run", "qa-agents", "doctor")
    if ($Workspace) {
        $DoctorArguments += @("--workspace", $Workspace)
    }
    Invoke-UvChecked -Arguments $DoctorArguments -Label "Doctor offline"

    if ($RunId) {
        Invoke-UvChecked -Arguments @(
            "run", "qa-agents", "validate-run", "--run-id", $RunId
        ) -Label "Validacao do run"
    }

    if ($OfflineScript) {
        $ExampleArguments = @{
            Workspace = $Workspace
            OfflineScript = $OfflineScript
            Profile = $Profile
            Command = if ($FullExample) { "run" } else { "plan" }
        }
        if ($Backend) { $ExampleArguments.Backend = $Backend }
        if ($Cypress) { $ExampleArguments.Cypress = $Cypress }
        if ($Skills) { $ExampleArguments.Skills = $Skills }
        if ($Task) { $ExampleArguments.Task = $Task }
        if ($FullExample) { $ExampleArguments.AllowCypressExecution = $true }
        Write-Host "`n== Exemplo offline =="
        & (Join-Path $PSScriptRoot "run-example.ps1") @ExampleArguments
    }

    if ($OnlineProbe) {
        Write-Warning "O probe online fara chamadas faturaveis a OpenRouter."
        Invoke-UvChecked -Arguments @(
            "run", "qa-agents", "provider-probe", "--profile", $Profile, "--mode", $Mode
        ) -Label "Provider probe online"
    }

    Write-Host "`nAceite automatizado concluido. Complete os itens manuais em docs/acceptance-checklist.md."
}
finally {
    Pop-Location
}
