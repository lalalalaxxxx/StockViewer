param([string]$SshHost = $env:ETF_SSH_HOST)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).ProviderPath
$stash = Join-Path $root '.private'
$null = New-Item -ItemType Directory -Force -Path $stash
$null = & icacls.exe $stash /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):(OI)(CI)F"
if ($LASTEXITCODE -ne 0) { throw 'Cannot protect local files' }
$targetConfig = Join-Path $stash 'deploy-host.txt'
if (-not $SshHost -and (Test-Path -LiteralPath $targetConfig)) { $SshHost = (Get-Content -Raw -LiteralPath $targetConfig).Trim() }
if ($SshHost -notmatch '^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$') { throw 'Set ETF_SSH_HOST or supply -SshHost.' }
if (-not (Test-Path -LiteralPath (Join-Path $root 'cloud/etf-watch.service'))) { throw 'Configure cloud/etf-watch.service from the example first.' }
$stage = ssh.exe -o BatchMode=yes $SshHost "mktemp -d /tmp/etf-upload.XXXXXXXX"
if ($LASTEXITCODE -ne 0 -or $stage -notmatch '^/tmp/etf-upload\.[A-Za-z0-9]+$') { throw 'No staging directory' }
$archive = Join-Path $stash 'app.tgz'
Push-Location $root
try {
  tar.exe -czf $archive cloud/etf-watch.service cloud/release.sh cloud/etf-watch.caddy web package.json package-lock.json market.mjs analysis.mjs server.mjs alerts.mjs watchlist.mjs close.mjs security.mjs volume.mjs flow.mjs dividends.mjs access.mjs watch.test.mjs alerts.test.mjs watchlist.test.mjs close.test.mjs security.test.mjs volume.test.mjs flow.test.mjs dividends.test.mjs access.test.mjs holders.json pool.json
  if ($LASTEXITCODE -ne 0) { throw 'Unable to package' }
  scp.exe -q -o BatchMode=yes $archive "${SshHost}:$stage/app.tgz"
  if ($LASTEXITCODE -ne 0) { throw 'Upload failed' }
  ssh.exe -o BatchMode=yes $SshHost "cd $stage && tar -xzf app.tgz && mkdir seed && sed -i 's/\r$//' cloud/release.sh cloud/etf-watch.service"
  if ($LASTEXITCODE -ne 0) { throw 'Cannot extract release' }
  $seed = @('data/calendar.json','data/quotes.json','data/history.json','data/minutes.json','data/record.json','data/market-flow.json') | Where-Object {Test-Path -LiteralPath $_}
  if ($seed) {
    scp.exe -q -o BatchMode=yes $seed "${SshHost}:$stage/seed/"
    if ($LASTEXITCODE -ne 0) { throw 'Unable to seed intraday data' }
  }
  ssh.exe -o BatchMode=yes $SshHost "cd $stage && bash cloud/release.sh"
  if ($LASTEXITCODE -ne 0) { throw "Release error in $stage" }
  Write-Output "Staging: $stage"
} finally {Pop-Location}
