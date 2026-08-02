[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Workspace,

    [Parameter(Mandatory = $true)]
    [string]$OfflineScript,

    [string]$Backend,
    [string]$Cypress,
    [string]$Skills,
    [string]$Task,

    [ValidateSet("C2", "C3")]
    [string]$Profile = "C2",

    [ValidateSet("plan", "run")]
    [string]$Command = "plan",

    [switch]$AllowCypressExecution
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Assert-PublicPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Value,
        [Parameter(Mandatory = $true)]
        [string]$Label
    )

    $Segments = $Value -split "[\\/]"
    foreach ($Segment in $Segments) {
        if ($Segment -match "(?i)vault" -or $Segment -match "(?i)^\.env(?:\..*)?$") {
            throw "$Label aponta para um path sensivel recusado."
        }
    }
}

if ($Command -eq "run" -and -not $AllowCypressExecution) {
    throw "O comando run executa Cypress e pode fazer HTTP. Acrescente -AllowCypressExecution apos revisar a URL."
}
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) {
    throw "Workspace inexistente ou nao e diretorio: $Workspace"
}
if (-not (Test-Path -LiteralPath $OfflineScript -PathType Leaf)) {
    throw "Offline script inexistente ou nao e arquivo: $OfflineScript"
}

$WorkspacePath = (Resolve-Path -LiteralPath $Workspace).Path
$OfflineScriptPath = (Resolve-Path -LiteralPath $OfflineScript).Path
Assert-PublicPath -Value $WorkspacePath -Label "Workspace"
Assert-PublicPath -Value $OfflineScriptPath -Label "Offline script"

$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$UvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($null -eq $UvCommand) {
    throw "uv nao foi encontrado no PATH. Execute scripts/setup.ps1 primeiro."
}

$CliArguments = @(
    "run",
    "qa-agents",
    $Command,
    "--workspace",
    $WorkspacePath,
    "--profile",
    $Profile,
    "--mode",
    "balanced",
    "--offline-script",
    $OfflineScriptPath
)
foreach ($Option in @(
        @{ Name = "--backend"; Value = $Backend },
        @{ Name = "--cypress"; Value = $Cypress },
        @{ Name = "--skills"; Value = $Skills },
        @{ Name = "--task"; Value = $Task }
    )) {
    if ($Option.Value) {
        Assert-PublicPath -Value $Option.Value -Label $Option.Name
        $CliArguments += @($Option.Name, $Option.Value)
    }
}

$PreviousOpenRouterKey = [Environment]::GetEnvironmentVariable("OPENROUTER_API_KEY", "Process")
$PreviousLangSmithTracing = [Environment]::GetEnvironmentVariable("LANGSMITH_TRACING", "Process")

Push-Location -LiteralPath $ProjectRoot
try {
    $env:OPENROUTER_API_KEY = ""
    $env:LANGSMITH_TRACING = "false"
    Write-Host "Executando exemplo offline em modo '$Command'. Nenhuma chamada LLM sera feita."
    & $UvCommand.Source @CliArguments
    if ($LASTEXITCODE -ne 0) {
        throw "O exemplo offline falhou com exit code $LASTEXITCODE."
    }
}
finally {
    if ($null -eq $PreviousOpenRouterKey) {
        Remove-Item Env:OPENROUTER_API_KEY -ErrorAction SilentlyContinue
    }
    else {
        $env:OPENROUTER_API_KEY = $PreviousOpenRouterKey
    }
    if ($null -eq $PreviousLangSmithTracing) {
        Remove-Item Env:LANGSMITH_TRACING -ErrorAction SilentlyContinue
    }
    else {
        $env:LANGSMITH_TRACING = $PreviousLangSmithTracing
    }
    Pop-Location
}
