param([switch]$Stop, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$port = if ($env:ETF_PORT) { [int]$env:ETF_PORT } else { 8765 }
$base = "http://127.0.0.1:$port"
$entry = Join-Path $PSScriptRoot 'server.mjs'
function Get-EtfService {
    try { return (Invoke-RestMethod -Uri "$base/health" -TimeoutSec 2) }
    catch { return $null }
}
$service = Get-EtfService
if ($service -and $service.app -ne 'etf-watch') { throw "Port $port is already in use." }
if ($Stop) {
    if ($service) {
        $null = Invoke-RestMethod -Uri "$base/api/stop" -Method Post -Headers @{ 'X-ETF-Watch' = '1' }
        Write-Output 'ETF Watch stopped.'
    }
    return
}
if (-not $service) {
    $node = (Get-Command node.exe).Source
    $logs = New-Item -Path (Join-Path $PSScriptRoot 'data') -ItemType Directory -Force
    $proc = Start-Process -FilePath $node -ArgumentList @('"' + $entry + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs.FullName 'server.log') -RedirectStandardError (Join-Path $logs.FullName 'errors.log') -PassThru
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 250
        if ($proc.HasExited) { throw 'ETF Watch failed to start. See data\errors.log.' }
        if ((Get-EtfService).app -eq 'etf-watch') { break }
    }
    if ((Get-EtfService).app -ne 'etf-watch') { throw 'ETF Watch is unavailable.' }
}
Write-Output $base
if (-not $NoBrowser) { Start-Process -FilePath "$base/" }
