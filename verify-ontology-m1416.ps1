param([switch]$ReuseBuild,[switch]$TrialWeKnora,[switch]$ProbeAuto)
$ErrorActionPreference='Stop'
Push-Location -LiteralPath $PSScriptRoot
$old = @{}
try {
    $settings = @{ ONTOLOGY_TEAM='0'; ONTOLOGY_READ_ONLY='0'; ONTOLOGY_QA_VIDEO='0'; ONTOLOGY_CONNECTIONS='[]'; ONTOLOGY_INFERENCE_PROFILES='[]' }
    foreach ($key in $settings.Keys) {
        $old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
        [Environment]::SetEnvironmentVariable($key,$settings[$key],'Process')
    }
    $node = Join-Path $PSScriptRoot '.tmp/runtime/node_modules/node-win-x64/bin/node.exe'
    if (!(Test-Path -LiteralPath $node)) { $node=(Get-Command node.exe).Source }
    & .\verify-ontology-m11.ps1 -ReuseBuild:$ReuseBuild
    if ($TrialWeKnora) { & .\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto:$ProbeAuto }
    foreach ($name in @('m6','integrations','team','verify')) {
        & $node --env-file=.env.ontology.local "scripts/ontology-$name.mjs"
        if ($LASTEXITCODE) { throw "Failed $name" }
    }
    Push-Location packages/busabase-core
    try {
        & $node ../../node_modules/vitest/vitest.mjs run tests/ontology-explorer.test.ts tests/ontology.test.ts tests/ontology-ai.test.ts tests/ontology-evidence.test.ts tests/ontology-final.test.ts tests/ontology-weknora-browser.test.ts tests/ontology-sync.test.ts tests/ontology-impact.test.ts tests/ontology-grounding.test.ts tests/ontology-plan.test.ts tests/ontology-language.test.ts tests/ontology-fusion.test.ts tests/ontology-enterprise.test.ts tests/dump-schema-coverage.test.ts
        if ($LASTEXITCODE) { throw 'Ontology unit tests failed' }
    } finally { Pop-Location }
} finally {
    foreach ($key in $old.Keys) { [Environment]::SetEnvironmentVariable($key,$old[$key],'Process') }
    Pop-Location
}
