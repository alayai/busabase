param(
    [switch]$ReuseBuild,
    [switch]$TrialWeKnora,
    [switch]$ProbeAuto,
    [switch]$Scale,
    [switch]$Final
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
$oldToken = $env:ONTOLOGY_M9_WK_TOKEN
$oldKb = $env:ONTOLOGY_M9_WK_KB
$oldDoc = $env:ONTOLOGY_M9_WK_DOC
try {
    $node = Join-Path $PSScriptRoot '.tmp/runtime/node_modules/node-win-x64/bin/node.exe'
    if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
    if (!(Test-Path -LiteralPath '.env.ontology.local')) { throw 'Run start-ontology.bat first' }
    if (!$ReuseBuild) {
        Push-Location -LiteralPath 'apps/busabase'
        try {
            & $node ../../node_modules/next/dist/bin/next build
            if ($LASTEXITCODE) { throw 'Next build failed' }
        } finally { Pop-Location }
    }
    if ($TrialWeKnora -and !$oldToken) {
        # Only this Windows user's disposable account from the isolated local trial.
        $cred = Import-Clixml -LiteralPath .tmp/m9-trial.xml
        if ($cred.UserName -notmatch '^m9qa[a-f0-9]{10}@example\.invalid$') { throw 'Expected an M9 QA account' }
        $session = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18082/api/v1/auth/login' -MaximumRedirection 0 -ContentType 'application/json' -Body (@{
            email=$cred.UserName
            password=$cred.GetNetworkCredential().Password
        } | ConvertTo-Json)
        if (!$session.token) { throw 'Local WeKnora trial login failed' }
        $env:ONTOLOGY_M9_WK_TOKEN = $session.token
        $env:ONTOLOGY_M9_WK_KB = (Get-Content -Raw -LiteralPath .tmp/m9-kb2.txt).Trim()
        $env:ONTOLOGY_M9_WK_DOC = (Get-Content -Raw -LiteralPath .tmp/m9-doc2.txt).Trim()
    }
    if (!$TrialWeKnora) { $env:ONTOLOGY_M9_WK_TOKEN = $null }
    $options = @()
    if ($ProbeAuto) { $options += '--probe-auto' }
    if ($Scale) { $options += '--scale' }
    if ($Final) { $options += '--final' }
    $ErrorActionPreference = 'Continue'
    & $node --env-file=.env.ontology.local scripts/ontology-m910.mjs @options
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE) { throw 'M9 / M10 verification failed' }
} finally {
    $env:ONTOLOGY_M9_WK_TOKEN = $oldToken
    $env:ONTOLOGY_M9_WK_KB = $oldKb
    $env:ONTOLOGY_M9_WK_DOC = $oldDoc
    Pop-Location
}
