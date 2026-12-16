<#
.SYNOPSIS
  Scenarios 1-5 on Windows PowerShell, each repeated REPEATS times (default 3) on a fresh database and server.
.EXAMPLE
  .\benchmarks\run-scenarios.ps1
.EXAMPLE
  .\benchmarks\run-scenarios.ps1 -Repeats 5
#>
[CmdletBinding()]
param(
  [int]$Repeats = $(if ($env:REPEATS) { [int]$env:REPEATS } else { 3 })
)

$ErrorActionPreference = 'Stop'
$backendDir = Split-Path -Parent $PSScriptRoot
Push-Location $backendDir

function Invoke-ScenarioGroup {
  param(
    [string]$Label,
    [hashtable]$EnvVars
  )
  $saved = @{}
  foreach ($key in $EnvVars.Keys) {
    $item = Get-Item -Path "Env:$key" -ErrorAction SilentlyContinue
    $saved[$key] = @{ Existed = ($null -ne $item); Value = if ($null -ne $item) { $item.Value } else { $null } }
    Set-Item -Path "Env:$key" -Value ([string]$EnvVars[$key])
  }
  try {
    for ($i = 1; $i -le $Repeats; $i++) {
      Write-Host ""
      Write-Host "######## $Label (run $i of $Repeats) ########"
      & (Join-Path $PSScriptRoot 'scenario.ps1') "$Label-r$i"
      if ($LASTEXITCODE -ne 0) {
        throw "Scenario $Label-r$i failed with exit code $LASTEXITCODE"
      }
    }
  } finally {
    foreach ($key in $EnvVars.Keys) {
      if ($saved[$key].Existed) {
        Set-Item -Path "Env:$key" -Value $saved[$key].Value
      } else {
        Remove-Item -Path "Env:$key" -ErrorAction SilentlyContinue
      }
    }
  }
}

try {
  Invoke-ScenarioGroup -Label 's1-100-orders'       -EnvVars @{ MODE = 'iterations'; ORDERS = '100';   VUS = '10' }
  Invoke-ScenarioGroup -Label 's2-1000-orders'      -EnvVars @{ MODE = 'iterations'; ORDERS = '1000';  VUS = '20' }
  Invoke-ScenarioGroup -Label 's3-10000-orders'     -EnvVars @{ MODE = 'iterations'; ORDERS = '10000'; VUS = '50' }
  Invoke-ScenarioGroup -Label 's4-concurrent-100vus' -EnvVars @{ MODE = 'vus';       VUS = '100';      DURATION = '30s' }
  Invoke-ScenarioGroup -Label 's5-rate-1000-per-sec' -EnvVars @{ MODE = 'rate';      RATE = '1000';    DURATION = '30s' }

  Write-Host ""
  Write-Host "All scenarios finished. Now run:  npm run bench:report"
} finally {
  Pop-Location
}
