param(
    [switch]$ReuseBuild,
    [switch]$TrialWeKnora,
    [switch]$ProbeAuto,
    [switch]$ServeTrial
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
$token = $env:ONTOLOGY_M11_WK_TOKEN
$kb = $env:ONTOLOGY_M11_WK_KB
$doc = $env:ONTOLOGY_M11_WK_DOC
try {
    $node = Join-Path $PSScriptRoot '.tmp/runtime/node_modules/node-win-x64/bin/node.exe'
    if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
    if (!(Test-Path -LiteralPath '.env.ontology.local')) { throw 'Start the local stack first' }
    if ($ServeTrial) { $TrialWeKnora = $true }
    if (!$ReuseBuild -and !$ServeTrial) {
        Push-Location -LiteralPath 'apps/busabase'
        try {
            & $node ../../node_modules/next/dist/bin/next build
            if ($LASTEXITCODE) { throw 'Next build failed' }
        } finally { Pop-Location }
    }
    if ($TrialWeKnora -and !$token) {
        $cred = Import-Clixml -LiteralPath .tmp/m9-trial.xml
        if ($cred.UserName -notmatch '^m9qa[a-f0-9]{10}@example\.invalid$') { throw 'Expected the isolated QA account' }
        $session = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18082/api/v1/auth/login' -MaximumRedirection 0 -ContentType 'application/json' -Body (@{
            email=$cred.UserName
            password=$cred.GetNetworkCredential().Password
        } | ConvertTo-Json)
        if (!$session.token) { throw 'WeKnora QA login failed' }
        $env:ONTOLOGY_M11_WK_TOKEN = $session.token
        $env:ONTOLOGY_M11_WK_KB = (Get-Content -Raw -LiteralPath .tmp/m9-kb2.txt).Trim()
        $env:ONTOLOGY_M11_WK_DOC = (Get-Content -Raw -LiteralPath .tmp/m9-doc2.txt).Trim()
    }
    if ($ServeTrial) {
        Push-Location -LiteralPath 'apps/busabase'
        try {
            & $node --env-file=../../.env.ontology.local --import ../../scripts/ontology-m11-demo.mjs ../../node_modules/next/dist/bin/next start --hostname 127.0.0.1 -p 15443
            if ($LASTEXITCODE) { throw 'Trial demo failed' }
        } finally { Pop-Location }
        return
    }
    $options = @()
    if ($ProbeAuto) { $options += '--probe-auto' }
    if ($TrialWeKnora) { $options += '--trial' }
    $ErrorActionPreference = 'Continue'
    & $node --env-file=.env.ontology.local scripts/ontology-m11.mjs @options
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE) { throw 'M11 verification failed' }
} finally {
    $env:ONTOLOGY_M11_WK_TOKEN=$token
    $env:ONTOLOGY_M11_WK_KB=$kb
    $env:ONTOLOGY_M11_WK_DOC=$doc
    Pop-Location
}
