<#
.SYNOPSIS
  One hermetic benchmark scenario on Windows: fresh database -> fresh API process -> warm-up -> measured run -> results saved.
.EXAMPLE
  $env:MODE='iterations'; $env:ORDERS='1000'; $env:VUS='20'; .\benchmarks\scenario.ps1 s2-1000-orders
.EXAMPLE
  $env:RUNNER='node benchmarks/ws.bench.js --connections=1000'; .\benchmarks\scenario.ps1 ws-1000
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Label = $env:LABEL
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($Label)) {
  Write-Error "usage: benchmarks/scenario.ps1 <label>"
  exit 1
}

$backendDir = Split-Path -Parent $PSScriptRoot
Push-Location $backendDir

$savedEnv = @{}
function Save-And-SetEnv {
  param([string]$Name, [string]$Value)
  if (-not $savedEnv.ContainsKey($Name)) {
    $item = Get-Item -Path "Env:$Name" -ErrorAction SilentlyContinue
    $savedEnv[$Name] = @{
      Existed = ($null -ne $item)
      Value   = if ($null -ne $item) { $item.Value } else { $null }
    }
  }
  Set-Item -Path "Env:$Name" -Value $Value
}

function Restore-Env {
  foreach ($entry in $savedEnv.GetEnumerator()) {
    if ($entry.Value.Existed) {
      Set-Item -Path "Env:$($entry.Key)" -Value $entry.Value.Value
    } else {
      Remove-Item -Path "Env:$($entry.Key)" -ErrorAction SilentlyContinue
    }
  }
}

function Test-PortInUse {
  param([int]$Port)
  $tcpListeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($tcpListeners) {
    $owners = ($tcpListeners | Select-Object -ExpandProperty OwningProcess -Unique) -join ', '
    return "Port $Port is already listening (PID(s): $owners)."
  }
  foreach ($hostAddr in @('127.0.0.1', '::1')) {
    $client = $null
    try {
      $client = [System.Net.Sockets.TcpClient]::new()
      $async = $client.BeginConnect($hostAddr, $Port, $null, $null)
      if ($async.AsyncWaitHandle.WaitOne(300, $false)) {
        $client.EndConnect($async)
        return "Port $Port is already accepting connections on $hostAddr."
      }
    } catch {
      # Not listening on this address
    } finally {
      if ($null -ne $client) { $client.Dispose() }
    }
  }
  return $null
}

$serverProc = $null
$monitorProc = $null
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$resultsDir = Join-Path $backendDir 'benchmarks\results'
$stopFile = Join-Path $resultsDir ".monitor-stop-$ts-$Label"
$warmupFile = Join-Path $resultsDir '.warmup.json'
$serverLog = Join-Path $resultsDir "$ts-server-$Label.log"
$serverErrLog = Join-Path $resultsDir "$ts-server-$Label.err.log"
$monitorLog = Join-Path $resultsDir "$ts-monitor-$Label.log"
$monitorErrLog = Join-Path $resultsDir "$ts-monitor-$Label.err.log"

try {
  $benchEnvPath = Join-Path $backendDir 'benchmarks\bench.env'
  foreach ($rawLine in Get-Content -Path $benchEnvPath) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith('#')) { continue }
    $eqIdx = $line.IndexOf('=')
    if ($eqIdx -lt 1) { continue }
    $k = $line.Substring(0, $eqIdx).Trim()
    $v = $line.Substring($eqIdx + 1).Trim()
    Save-And-SetEnv -Name $k -Value $v
  }

  $port = if ($env:PORT) { [int]$env:PORT } else { 4000 }
  Save-And-SetEnv -Name 'PORT' -Value ([string]$port)
  Save-And-SetEnv -Name 'LABEL' -Value $Label
  Save-And-SetEnv -Name 'BASE_URL' -Value "http://localhost:$port/api/v1"
  Save-And-SetEnv -Name 'WS_URL' -Value "http://localhost:$port"

  New-Item -ItemType Directory -Path $resultsDir -Force | Out-Null

  $conflict = Test-PortInUse -Port $port
  if ($conflict) {
    throw "$conflict Stop any existing development server on port $port before running benchmarks. No processes were terminated."
  }

  $traders = if ($env:TRADERS) { $env:TRADERS } else { '100' }
  $instruments = if ($env:INSTRUMENTS) { $env:INSTRUMENTS } else { '4' }
  $units = if ($env:UNITS) { $env:UNITS } else { '200' }
  $seed = if ($env:SEED) { $env:SEED } else { '1' }

  Write-Host '==> fresh benchmark database'
  & node benchmarks/setup.js "--traders=$traders" "--instruments=$instruments" "--units=$units" "--seed=$seed"
  if ($LASTEXITCODE -ne 0) { throw "benchmarks/setup.js failed with exit code $LASTEXITCODE" }

  Write-Host '==> starting the API'
  $serverProc = Start-Process -FilePath 'node' `
    -ArgumentList @('src/server.js') `
    -WorkingDirectory $backendDir `
    -NoNewWindow `
    -PassThru `
    -RedirectStandardOutput $serverLog `
    -RedirectStandardError $serverErrLog

  $ready = $false
  for ($attempt = 0; $attempt -lt 80; $attempt++) {
    if ($serverProc.HasExited) {
      throw "The benchmark API exited prematurely (exit code $($serverProc.ExitCode)). See $serverLog"
    }
    try {
      $resp = Invoke-WebRequest -Uri "http://localhost:$port/ready" -UseBasicParsing -TimeoutSec 2
      if ($resp.StatusCode -eq 200) {
        $ready = $true
        break
      }
    } catch {
      # Wait until ready
    }
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) {
    throw "The API did not become ready within 40s. See $serverLog"
  }

  $runner = $env:RUNNER
  if ([string]::IsNullOrWhiteSpace($runner)) {
    $warmupOrders = if ($env:WARMUP_ORDERS) { $env:WARMUP_ORDERS } else { '300' }
    Write-Host "==> warm-up: $warmupOrders orders (not recorded)"

    $warmupKeys = @('MODE', 'ORDERS', 'VUS', 'RUN_ID', 'OUT_FILE')
    $savedWarmup = @{}
    foreach ($wk in $warmupKeys) {
      $wi = Get-Item -Path "Env:$wk" -ErrorAction SilentlyContinue
      $savedWarmup[$wk] = @{ Existed = ($null -ne $wi); Value = if ($null -ne $wi) { $wi.Value } else { $null } }
    }
    try {
      $env:MODE = 'iterations'
      $env:ORDERS = $warmupOrders
      $env:VUS = '10'
      $env:RUN_ID = "$ts-$Label-warmup"
      $env:OUT_FILE = $warmupFile
      & k6 run --quiet benchmarks/k6/orders.js *> $null
      if ($LASTEXITCODE -ne 0) { throw "Warm-up k6 run failed with exit code $LASTEXITCODE" }
    } finally {
      foreach ($wk in $warmupKeys) {
        if ($savedWarmup[$wk].Existed) {
          Set-Item -Path "Env:$wk" -Value $savedWarmup[$wk].Value
        } else {
          Remove-Item -Path "Env:$wk" -ErrorAction SilentlyContinue
        }
      }
      Remove-Item -Path $warmupFile -Force -ErrorAction SilentlyContinue
    }
    $runner = 'k6 run benchmarks/k6/orders.js'
  }

  $monitorOut = Join-Path $resultsDir "$ts-monitor-$Label.json"
  $monitorProc = Start-Process -FilePath 'node' `
    -ArgumentList @('benchmarks/monitor.js', '--label', $Label, '--out', $monitorOut, '--url', "http://localhost:$port/internal/metrics", '--stop-file', $stopFile) `
    -WorkingDirectory $backendDir `
    -NoNewWindow `
    -PassThru `
    -RedirectStandardOutput $monitorLog `
    -RedirectStandardError $monitorErrLog
  Start-Sleep -Seconds 1

  Write-Host '==> measured run'
  Save-And-SetEnv -Name 'OUT_FILE' -Value (Join-Path $resultsDir "$ts-http-$Label.json")
  Save-And-SetEnv -Name 'RUN_ID' -Value "$ts-$Label"

  $global:LASTEXITCODE = 0
  Invoke-Expression $runner
  if ($LASTEXITCODE -ne 0) {
    throw "Measured runner failed with exit code $LASTEXITCODE"
  }
  Write-Host "==> done: $Label"
} finally {
  if ($null -ne $monitorProc -and -not $monitorProc.HasExited) {
    try {
      New-Item -ItemType File -Path $stopFile -Force | Out-Null
      if (-not $monitorProc.WaitForExit(5000)) {
        Stop-Process -Id $monitorProc.Id -Force -ErrorAction SilentlyContinue
        $monitorProc.WaitForExit(2000) | Out-Null
      }
    } catch {
      Stop-Process -Id $monitorProc.Id -Force -ErrorAction SilentlyContinue
    }
  }
  Remove-Item -Path $stopFile -Force -ErrorAction SilentlyContinue

  if ($null -ne $serverProc -and -not $serverProc.HasExited) {
    Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
    $serverProc.WaitForExit(5000) | Out-Null
  }

  if ((Test-Path $serverErrLog)) {
    $errContent = Get-Content -Path $serverErrLog -Raw -ErrorAction SilentlyContinue
    if (-not [string]::IsNullOrEmpty($errContent)) {
      Add-Content -Path $serverLog -Value $errContent -ErrorAction SilentlyContinue
    }
    Remove-Item -Path $serverErrLog -Force -ErrorAction SilentlyContinue
  }
  if ((Test-Path $monitorErrLog)) {
    $mErrContent = Get-Content -Path $monitorErrLog -Raw -ErrorAction SilentlyContinue
    if (-not [string]::IsNullOrEmpty($mErrContent)) {
      Add-Content -Path $monitorLog -Value $mErrContent -ErrorAction SilentlyContinue
    }
    Remove-Item -Path $monitorErrLog -Force -ErrorAction SilentlyContinue
  }

  Remove-Item -Path $warmupFile -Force -ErrorAction SilentlyContinue
  Restore-Env
  Pop-Location
}
