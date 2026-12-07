param(
    [ValidateSet('Install', 'EnableBot', 'DisableBot', 'StopBot', 'RestartBot', 'Status', 'Remove')]
    [string]$Action = 'Status'
)
$ErrorActionPreference = 'Stop'
$workspace = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$botTask = 'Mizuki-Bot'
$backupTask = 'Mizuki-DailyBackup'

function Stop-MizukiManaged {
    Disable-ScheduledTask -TaskName $botTask | Out-Null
    $lock = Join-Path $workspace '.mizuki-supervisor.lock'
    if (Test-Path -LiteralPath $lock) {
        $supervisorPid = 0
        if (![int]::TryParse((Get-Content -Raw -LiteralPath $lock).Trim(), [ref]$supervisorPid)) {
            throw 'PID supervisor tidak sah.'
        }
        $process = Get-CimInstance Win32_Process -Filter "ProcessId=$supervisorPid"
        if ($null -ne $process) {
            $entry = Join-Path $workspace 'dist\tools\supervisor.js'
            if ($process.Name -ne 'node.exe' -or !$process.CommandLine.Contains($entry) -or $process.CommandLine.Contains('--backup')) {
                throw 'PID tidak sepadan dengan supervisor Mizuki.'
            }
            & "$env:SystemRoot\System32\taskkill.exe" /PID $supervisorPid /T /F | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Supervisor tidak dapat dihentikan.' }
        }
    }
    Stop-ScheduledTask -TaskName $botTask
}

if ($Action -eq 'StopBot' -or $Action -eq 'RestartBot') {
    Stop-MizukiManaged
    if ($Action -eq 'StopBot') { Write-Output 'Mizuki berhenti dan auto-start dimatikan.'; exit }
    & $PSCommandPath -Action EnableBot
    exit $LASTEXITCODE
}

if ($Action -eq 'Status') {
    foreach ($name in @($botTask, $backupTask)) {
        $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
        if ($null -eq $task) { Write-Output "$name : belum dipasang"; continue }
        $info = Get-ScheduledTaskInfo -TaskName $name
        [pscustomobject]@{ Name = $name; State = $task.State; LastResult = $info.LastTaskResult; NextRun = $info.NextRunTime }
    }
    exit
}
if ($Action -eq 'DisableBot') {
    Disable-ScheduledTask -TaskName $botTask | Out-Null
    Write-Output 'Auto-start dimatikan. Perubahan ini tidak menghentikan bot yang sedang berjalan.'
    exit
}
if ($Action -eq 'Remove') {
    foreach ($name in @($botTask, $backupTask)) {
        $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
        if ($null -ne $task) {
            if ($task.State -eq 'Running') { throw "Hentikan $name sebelum membuang task." }
            Unregister-ScheduledTask -TaskName $name -Confirm:$false
        }
    }
    exit
}
if ($Action -eq 'EnableBot') {
    $creds = Join-Path $workspace 'auth_state\creds.json'
    $paired = $false
    if (Test-Path -LiteralPath $creds) {
        $credentials = Get-Content -Raw -LiteralPath $creds | ConvertFrom-Json
        $paired = ($credentials.registered -eq $true) -or (
            ([string]$credentials.me.id).EndsWith('@s.whatsapp.net') -and
            [bool]$credentials.account.accountSignature
        )
    }
    if (!$paired) {
        throw 'Pair WhatsApp dahulu menggunakan npm start.'
    }
    $lockPath = Join-Path $workspace '.mizuki.lock'
    if (Test-Path -LiteralPath $lockPath) {
        $botPid = 0
        if ([int]::TryParse((Get-Content -Raw -LiteralPath $lockPath).Trim(), [ref]$botPid)) {
            if (Get-Process -Id $botPid -ErrorAction SilentlyContinue) { throw 'Hentikan bot manual dahulu sebelum EnableBot.' }
        }
    }
    Enable-ScheduledTask -TaskName $botTask | Out-Null
    Start-ScheduledTask -TaskName $botTask
    Write-Output 'Auto-start Mizuki aktif.'
    exit
}

$node = (Get-Command node.exe -ErrorAction Stop).Source
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$runner = Join-Path $PSScriptRoot 'windows-run.ps1'
$arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $runner + '" -NodePath "' + $node + '"'
$supervisor = Join-Path $workspace 'dist\tools\supervisor.js'
if (!(Test-Path -LiteralPath $supervisor)) { throw 'Jalankan npm run build dahulu.' }
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$existing = Get-ScheduledTask -TaskName $botTask -ErrorAction SilentlyContinue
if ($null -ne $existing) { throw "$botTask sudah wujud. Semak dengan Status; task tidak ditimpa." }
$existing = Get-ScheduledTask -TaskName $backupTask -ErrorAction SilentlyContinue
if ($null -ne $existing) { throw "$backupTask sudah wujud. Semak dengan Status; task tidak ditimpa." }

# Register disabled first so login triggers cannot run an unpaired bot.
$settings.Enabled = $false
$bot = New-ScheduledTask -Action (New-ScheduledTaskAction -Execute $powershell `
    -Argument ($arguments + ' -Mode Bot') -WorkingDirectory $workspace) `
    -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $identity) -Settings $settings -Principal $principal `
    -Description 'Mizuki supervisor; enabled after WhatsApp pairing'
Register-ScheduledTask -TaskName $botTask -InputObject $bot | Out-Null

$backupSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
$backup = New-ScheduledTask -Action (New-ScheduledTaskAction -Execute $powershell `
    -Argument ($arguments + ' -Mode Backup') -WorkingDirectory $workspace) `
    -Trigger (New-ScheduledTaskTrigger -Daily -At '03:00') -Settings $backupSettings -Principal $principal `
    -Description 'Daily 03:00 local-time PostgreSQL backup with checksum and gzip verification'
Register-ScheduledTask -TaskName $backupTask -InputObject $backup | Out-Null
Write-Output 'Backup harian dipasang pada 03:00 waktu komputer; bot auto-start masih Disabled.'
Write-Output 'Task berjalan ketika pengguna Windows login. Backup terlepas dijalankan apabila tersedia.'
