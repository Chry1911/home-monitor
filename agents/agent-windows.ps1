# Home Monitor - agente Windows. Invia CPU, RAM, GPU, temperature e dischi al server.
param([string]$Server, [string]$Token, [int]$Seconds = 15, [switch]$Once, [switch]$Print, [switch]$Stream)
if (-not ($Print -or $Stream) -and -not ($Server -and $Token)) { Write-Output 'Servono -Server e -Token'; exit 1 }
if ($Print -or $Stream) { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false }
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

$cpuModel = ((Get-CimInstance Win32_Processor | Select-Object -First 1).Name -replace '\s+', ' ').Trim()
$osName = (Get-CimInstance Win32_OperatingSystem).Caption
$cards = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Remote|Virtual|Parsec|Meta|IddCx' } | ForEach-Object { $_.Name })
$smi = (Get-Command nvidia-smi.exe).Source
if (-not $smi -and (Test-Path "$env:SystemRoot\System32\nvidia-smi.exe")) { $smi = "$env:SystemRoot\System32\nvidia-smi.exe" }

function ConvertTo-Number($text) {
    $n = 0.0
    $t = ([string]$text -replace '[^\d,.\-]', '') -replace ',', '.'
    if ([double]::TryParse($t, 'Float', [Globalization.CultureInfo]::InvariantCulture, [ref]$n)) { return $n }
    return $null
}

# Se LibreHardwareMonitor e' aperto con il server web attivo, le sue temperature sono le piu' precise.
function Get-LhmTemps {
    $script:lhm = New-Object System.Collections.ArrayList
    function Read-Node($node, $parent) {
        if ($node.SensorId -match '/temperature/' -or ($node.Value -match 'C$' -and $node.Value -match [char]0xB0)) {
            $v = ConvertTo-Number $node.Value
            $gpu = $node.SensorId -match 'gpu' -or $parent -match 'GeForce|Radeon|Arc'
            $cpu = $node.SensorId -match 'cpu'
            if ($null -ne $v) { [void]$script:lhm.Add(@{ name = "$(if($cpu){'CPU '}elseif($gpu){'GPU '})$parent - $($node.Text)"; c = $v }) }
        }
        $next = $parent
        if ($node.HardwareId -or $node.ImageURL -match 'cpu|nvidia|amd|intel|ati|hdd|mainboard') { $next = $node.Text }
        foreach ($c in $node.Children) { Read-Node $c $next }
    }
    try { $r = Invoke-RestMethod 'http://127.0.0.1:8085/data.json' -TimeoutSec 2 -ErrorAction Stop } catch { return @() }
    Read-Node $r ''
    return @($script:lhm)
}

function Read-Cpu {
    $r = Get-CimInstance Win32_PerfRawData_PerfOS_Processor -Filter "Name='_Total'"
    @{ idle = [double]$r.PercentProcessorTime; time = [double]$r.Timestamp_Sys100NS }
}

# Byte totali dall'avvio, solo schede fisiche o Wi-Fi.
function Get-Net {
    $rx = 0.0; $tx = 0.0
    Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | Get-NetAdapterStatistics | ForEach-Object { $rx += $_.ReceivedBytes; $tx += $_.SentBytes }
    @{ rx = $rx; tx = $tx }
}

function Get-Sample {
    $os = Get-CimInstance Win32_OperatingSystem
    # Media sull'intervallo fra due letture dei contatori grezzi.
    $p = Read-Cpu
    if (-not $script:last) { $script:last = $p; Start-Sleep 1; $p = Read-Cpu }
    $dt = $p.time - $script:last.time
    $cpu = $null
    if ($dt -gt 0) { $cpu = [math]::Round([math]::Max(0, [math]::Min(100, 100 * (1 - ($p.idle - $script:last.idle) / $dt))), 1) }
    $script:last = $p

    $temps = @(Get-LhmTemps)
    if (-not $temps.Count) {
        $temps = @(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | ForEach-Object {
            $c = [math]::Round($_.HighPrecisionTemperature / 10 - 273.15, 1)
            if ($c -gt 5 -and $c -lt 130) { @{ name = ($_.Name -replace '^.*\.', '') + ' (ACPI)'; c = $c } }
        })
    }

    $gpus = @()
    if ($smi) {
        $gpus = @(& $smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw,power.limit --format=csv,noheader,nounits | ForEach-Object {
            $f = $_ -split ',\s*'
            if ($f.Count -ge 5) {
                $g = @{ name = $f[0]; load = ConvertTo-Number $f[1]; temp = ConvertTo-Number $f[2] }
                if ($f[3] -match '^\d') { $g.memUsed = [double]$f[3] * 1MB; $g.memTotal = [double]$f[4] * 1MB }
                if ($f.Count -ge 7) { $g.power = ConvertTo-Number $f[5]; $g.powerMax = ConvertTo-Number $f[6] }
                $g
            }
        })
    }
    $others = @($cards | Where-Object { -not $smi -or $_ -notmatch 'NVIDIA' })
    $load = $null
    if ($others.Count -eq 1 -and $gpus.Count -eq 0) {
        # Come Gestione attivita': somma per motore, poi il motore piu' occupato.
        $sum = @{}
        Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Filter 'UtilizationPercentage > 0' | ForEach-Object {
            $key = $_.Name -replace '^pid_\d+_', ''
            $sum[$key] += [double]$_.UtilizationPercentage
        }
        $load = 0
        foreach ($v in $sum.Values) { if ($v -gt $load) { $load = $v } }
        $load = [math]::Min(100, $load)
    }
    $gpuTemp = ($temps | Where-Object { $_.name -match '^GPU |^GFX' } | ForEach-Object { $_.c } | Measure-Object -Maximum).Maximum
    foreach ($n in $others) {
        $gpus += @{ name = $n; load = $load; temp = $(if ($others.Count -eq 1 -and $gpus.Count -eq 0) { $gpuTemp }) }
    }

    @{
        host = $env:COMPUTERNAME; os = $osName; cpuModel = $cpuModel
        cpu = $cpu; cores = [Environment]::ProcessorCount; net = Get-Net
        uptime = [math]::Round(($os.LocalDateTime - $os.LastBootUpTime).TotalSeconds)
        ram = @{ total = [double]$os.TotalVisibleMemorySize * 1024; used = ([double]$os.TotalVisibleMemorySize - $os.FreePhysicalMemory) * 1024 }
        disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.Size } | ForEach-Object {
            @{ name = $_.DeviceID; total = [double]$_.Size; used = [double]($_.Size - $_.FreeSpace) } })
        gpus = @($gpus); temps = @($temps)
        macs = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=TRUE' | Where-Object { $_.DefaultIPGateway } | ForEach-Object { $_.MACAddress })
    }
}

do {
    $json = Get-Sample | ConvertTo-Json -Depth 5 -Compress
    if ($Print -or $Stream) { [Console]::Out.WriteLine($json); [Console]::Out.Flush() }
    else {
        try {
            [void](Invoke-RestMethod "$Server/api/agent" -Method Post -Headers @{ 'X-Agent-Token' = $Token } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 8 -ErrorAction Stop)
            if ($Once) { 'Dati inviati correttamente.' }
        } catch { if ($Once) { Write-Output "Invio non riuscito: $($_.Exception.Message)"; exit 1 } }
    }
    if (-not $Once -and -not $Print) { Start-Sleep -Seconds $Seconds }
} until ($Once -or $Print)
