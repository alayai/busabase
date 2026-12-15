$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$runtime = Join-Path $PSScriptRoot '.tmp/runtime/node_modules/node-win-x64/bin'
if (Test-Path -LiteralPath "$runtime/node.exe") { $env:Path = "$runtime;$env:Path" }
if (!(Test-Path -LiteralPath '.env.ontology.local')) {throw 'Run start-ontology.bat first'}
$env:ONTOLOGY_LOCAL='1'
$env:NEXT_TELEMETRY_DISABLED='1'
Push-Location apps/busabase
try {
  node ../../node_modules/next/dist/bin/next build
  if ($LASTEXITCODE) {throw 'Build failed'}
} finally { Pop-Location }
node --env-file=.env.ontology.local scripts/ontology-verify.mjs
if ($LASTEXITCODE) {throw 'QA validation failed'}
node --env-file=.env.ontology.local scripts/ontology-integrations.mjs
if ($LASTEXITCODE) {throw 'M4-M5 integration validation failed'}
node --env-file=.env.ontology.local scripts/ontology-m6.mjs
if ($LASTEXITCODE) {throw 'M6 query validation failed'}
