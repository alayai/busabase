$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$runtime = Join-Path $PSScriptRoot '.tmp/runtime/node_modules/node-win-x64/bin'
if (Test-Path -LiteralPath "$runtime/node.exe") { $env:Path = "$runtime;$env:Path" }
if (([version](node -p "process.versions.node")) -lt [version]'24.18.0') {throw 'Please install Node 24.18+.'}
if (!(Test-Path -LiteralPath 'apps/busabase/node_modules/busabase-core')) {
  pnpm --filter "busabase..." --filter "busabase-sdk..." install --frozen-lockfile
  if ($LASTEXITCODE) {throw 'pnpm install failed'}
}
node scripts/ontology-env.mjs
if ($LASTEXITCODE) {throw 'Failed to generate environment'}
docker compose --env-file .env.ontology.local -f compose.ontology.yml up -d --wait
if ($LASTEXITCODE) {throw 'Docker services not ready'}
node --env-file=.env.ontology.local scripts/ontology-bootstrap.mjs
if ($LASTEXITCODE) {throw 'Storage bootstrap failed'}
Get-Content -LiteralPath .env.ontology.local | ForEach-Object {
  if($_ -match '^([A-Z_]+)=(.+)$'){[Environment]::SetEnvironmentVariable($Matches[1],$Matches[2],'Process')}
}
node packages/previewfile-core/scripts/copy-viewer-assets.mjs apps/busabase/public
if ($LASTEXITCODE) {throw 'Viewer assets could not be prepared'}
$worker = $null
if ($env:ONTOLOGY_READ_ONLY -ne '1' -and $env:ONTOLOGY_TEAM -ne '1' -and $env:ONTOLOGY_WORKER -ne 'off') {
  $worker = Start-Process -WindowStyle Hidden -PassThru -FilePath (Get-Command node.exe).Source -WorkingDirectory $PSScriptRoot -ArgumentList @('--conditions=react-server','--import','tsx','scripts/ontology-worker.mts')
}
try {
  Set-Location -LiteralPath 'apps/busabase'
  node ../../node_modules/next/dist/bin/next dev --hostname 127.0.0.1 -p 15420
} finally {
  if ($worker -and !$worker.HasExited) { $worker.Kill() }
}
