#requires -version 5.1
<#
  GB-AI — Guarded TEST-ONLY migration runner.

  Applies the ordered migration set to a SEPARATE Supabase test project.
  - Substitutes the four adapted `.test.sql` files for their originals.
  - Excludes the eight documented data-only migrations.
  - Refuses to run against production (ref rnmpfswimtnwopnddwgt).
  - Halts on the first SQL error.

  This script contains NO credentials, URLs, or secrets. It reads the target
  only from environment variables:
    TEST_DATABASE_URL          e.g. postgresql://postgres:<pw>@db.<ref>.supabase.co:5432/postgres
    EXPECTED_TEST_PROJECT_REF  e.g. <ref>

  DO NOT run against production. Review -WhatIfOnly output first.
#>
[CmdletBinding()]
param(
  [string]$MigrationRoot = (Join-Path $PSScriptRoot '..\migrations'),
  [string]$TestRoot      = $PSScriptRoot,
  [switch]$WhatIfOnly
)

$ErrorActionPreference = 'Stop'

# --- Fixed safety configuration (no secrets) ---------------------------------
$ProductionRef   = 'rnmpfswimtnwopnddwgt'
$ReplacedStamps  = @('20261114225000','20261115023000','20261126020000','20261126050000')
$SkippedStamps   = @('20261114230000','20261114222000','20261114223000','20261114224000',
                     '20261114231000','20261114232000','20261124120000','20261126040000')

function Fail([string]$msg) {
  Write-Host "PREFLIGHT FAILED: $msg" -ForegroundColor Red
  exit 1
}

function Stamp([System.IO.FileInfo]$f) {
  # First 14 chars of the basename are the sortable timestamp.
  return $f.BaseName.Substring(0, 14)
}

# --- 1. Required environment -------------------------------------------------
if (-not $env:TEST_DATABASE_URL)         { Fail 'TEST_DATABASE_URL is not set.' }
if (-not $env:EXPECTED_TEST_PROJECT_REF) { Fail 'EXPECTED_TEST_PROJECT_REF is not set.' }

$ref = $env:EXPECTED_TEST_PROJECT_REF
if ($ref -eq $ProductionRef) { Fail "EXPECTED_TEST_PROJECT_REF is the production ref; refusing." }

# --- 2. Host / ref verification ----------------------------------------------
try   { $uri = [System.Uri]$env:TEST_DATABASE_URL }
catch { Fail "TEST_DATABASE_URL is not a valid URI: $($_.Exception.Message)" }

$hostName = $uri.Host
if ([string]::IsNullOrWhiteSpace($hostName)) { Fail 'TEST_DATABASE_URL has no host.' }
if ($hostName -match [regex]::Escape($ProductionRef)) {
  Fail "Database host '$hostName' references the production project; refusing."
}
if ($hostName -notmatch [regex]::Escape($ref)) {
  Fail "Database host '$hostName' does not contain expected ref '$ref'."
}

# --- 3. psql availability ----------------------------------------------------
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
  Fail 'psql was not found on PATH.'
}

# --- 4. Build the ordered set ------------------------------------------------
$originals = @(Get-ChildItem -LiteralPath $MigrationRoot -Filter *.sql -File | Where-Object {
  $ts = Stamp $_
  ($SkippedStamps  -notcontains $ts) -and ($ReplacedStamps -notcontains $ts)
})

$testCopies = @(Get-ChildItem -LiteralPath $TestRoot -Filter *.test.sql -File)

# 4a. All four test copies must exist.
foreach ($ts in $ReplacedStamps) {
  if (-not ($testCopies | Where-Object { (Stamp $_) -eq $ts })) {
    Fail "Missing adapted test copy for $ts (.test.sql)."
  }
}

# 4b. No replaced original may be present.
foreach ($f in $originals) {
  if ($ReplacedStamps -contains (Stamp $f)) { Fail "Replaced original included: $($f.Name)" }
}

# 4c. No skipped migration may be present.
foreach ($ts in $SkippedStamps) {
  if ($originals | Where-Object { (Stamp $_) -eq $ts }) { Fail "Skipped migration included: $ts" }
}

# 4d. Chronological order by timestamp prefix.
$ordered = @($originals) + @($testCopies) | Sort-Object -Property @{ Expression = { Stamp $_ } }

# --- 5. Display the complete plan -------------------------------------------
Write-Host ''
Write-Host "Target host : $hostName"
Write-Host "Expected ref: $ref"
Write-Host "Mode        : $(if ($WhatIfOnly) { 'WHATIF (no execution)' } else { 'EXECUTE' })"
Write-Host ''
Write-Host 'Ordered migration set:'
$i = 0
foreach ($f in $ordered) {
  $i++
  $selfTx = (Get-Content -LiteralPath $f.FullName -Raw) -match '(?im)^\s*(begin|commit|rollback)\s*;'
  $txMode = if ($selfTx) { 'self-managed BEGIN/COMMIT' } else { 'wrapped in single tx (-1)' }
  Write-Host ("  {0,2}. {1}  [{2}]" -f $i, $f.Name, $txMode)
}
Write-Host ''

if ($WhatIfOnly) { Write-Host 'WhatIfOnly set; stopping before confirmation/execution.'; exit 0 }

# --- 6. Operator confirmation ------------------------------------------------
$answer = Read-Host "Type the exact test project ref to proceed ($ref)"
if ($answer -cne $ref) { Fail 'Confirmation did not match the expected test project ref.' }

# --- 7. Execute, halting on first error --------------------------------------
foreach ($f in $ordered) {
  $selfTx = (Get-Content -LiteralPath $f.FullName -Raw) -match '(?im)^\s*(begin|commit|rollback)\s*;'
  Write-Host "==> Applying $($f.Name)"
  if ($selfTx) {
    & psql $env:TEST_DATABASE_URL -v ON_ERROR_STOP=1 -q -f $f.FullName
  } else {
    & psql $env:TEST_DATABASE_URL -v ON_ERROR_STOP=1 -q -1 -f $f.FullName
  }
  if ($LASTEXITCODE -ne 0) { Fail "SQL error while applying $($f.Name) (psql exit $LASTEXITCODE)." }
}

Write-Host 'All migrations applied successfully.' -ForegroundColor Green