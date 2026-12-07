param(
    [string]$NodeExe = "",
    [switch]$Foreground,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs = @()
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$nodeCmd = if ($NodeExe) { $NodeExe } else { "node" }
$entryScript = Join-Path $PSScriptRoot "server\server.mjs"
$argsList = @($entryScript)

if ($ExtraArgs) {
    $argsList += $ExtraArgs
}

if ($Foreground) {
    $argsList += "--foreground"
    Write-Host "前台调试模式启动 Graph Modeling Platform ($nodeCmd server/server.mjs)..." -ForegroundColor Cyan
} else {
    $argsList += "--daemon"
    Write-Host "后台脱离模式启动 Graph Modeling Platform ($nodeCmd server/server.mjs)..." -ForegroundColor Cyan
}

& $nodeCmd @argsList
exit $LASTEXITCODE
