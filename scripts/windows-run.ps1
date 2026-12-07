param(
    [Parameter(Mandatory = $true)][string]$NodePath,
    [ValidateSet('Bot', 'Backup')][string]$Mode = 'Bot'
)
$ErrorActionPreference = 'Stop'
$workspace = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $workspace
$entry = Join-Path $workspace 'dist\tools\supervisor.js'
if ($Mode -eq 'Backup') { & $NodePath $entry --backup }
else { & $NodePath $entry }
exit $LASTEXITCODE
