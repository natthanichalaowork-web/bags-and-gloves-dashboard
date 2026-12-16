<#
  Registers the weekly Design-drive scan in Task Scheduler for the signed-in Windows user.
  Run once on the always-on office PC, from this folder:
    powershell -ExecutionPolicy Bypass -File .\Install-WeeklyTask.ps1
  Default: every Monday at 07:30. If the PC was off then, it runs as soon as it is back on.
#>
param([string]$Day = 'Monday', [string]$At = '07:30')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $here 'Sync-DesignDrive.ps1'
if (-not (Test-Path -LiteralPath (Join-Path $here 'config.json'))) { throw 'config.json is missing next to this file. See README.md.' }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" -WorkingDirectory $here
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $Day -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'Design drive weekly scan' -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Scans the Design share and updates the marketing dashboard (Design drive tab).' -Force | Out-Null
Write-Output "Scheduled: every $Day at $At. Run it now with:  Start-ScheduledTask -TaskName 'Design drive weekly scan'"
