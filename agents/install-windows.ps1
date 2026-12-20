# Home Monitor - installa l'agente come attivita' pianificata (PowerShell come amministratore).
# Per rimuoverlo: install-windows.ps1 -Remove
param([string]$Server, [string]$Token, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'HomeMonitorAgent'
$dir = Join-Path $env:ProgramFiles 'HomeMonitor'

$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Apri PowerShell con "Esegui come amministratore" e riprova.' -ForegroundColor Red; exit 1
}
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $name
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
if ($Remove) {
    if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
    Write-Host 'Agente rimosso.'; exit 0
}
if ($Server -notmatch '^https?://[\w.:-]+$' -or $Token -notmatch '^[\w-]{16,}$') {
    Write-Host 'Uso: install-windows.ps1 -Server http://IP-DEL-SERVER:8088 -Token TOKEN' -ForegroundColor Red; exit 1
}
New-Item -ItemType Directory -Force $dir | Out-Null
$agent = Join-Path $dir 'agent-windows.ps1'
Invoke-WebRequest "$Server/agent/agent-windows.ps1" -OutFile $agent -UseBasicParsing

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $agent -Server $Server -Token $Token -Once
if ($LASTEXITCODE) { Write-Host 'Il server non accetta i dati: controlla indirizzo, token e firewall.' -ForegroundColor Red; exit 1 }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$agent`" -Server $Server -Token $Token"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount
Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $settings -Principal $principal | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host 'Agente installato: il PC comparira'' nella dashboard entro 15 secondi.' -ForegroundColor Green
