param(
  [string]$BaseUrl = $(if ($env:ITCLUB_E2E_BASE_URL) { $env:ITCLUB_E2E_BASE_URL } else { 'http://127.0.0.1:18001' }),
  [string]$LegacySiteUrl = $(if ($env:ITCLUB_LEGACY_SITE_URL) { $env:ITCLUB_LEGACY_SITE_URL } else { $BaseUrl })
)

$ErrorActionPreference = 'Stop'

if (-not $env:E2E_ADMIN_USERNAME -or -not $env:E2E_ADMIN_PASSWORD) {
  throw 'Set E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD to the Super Admin credentials configured for the running integration stack.'
}

$env:ITCLUB_E2E_BASE_URL = $BaseUrl.TrimEnd('/')
$env:ITCLUB_LEGACY_SITE_URL = $LegacySiteUrl.TrimEnd('/')

function Invoke-NpmCheck {
  param(
    [string]$Name,
    [string[]]$NpmArguments
  )

  Write-Host "`n>>> $Name"
  & npm --prefix frontend @NpmArguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Name failed with exit code $LASTEXITCODE."
  }
}

Invoke-NpmCheck -Name 'Frontend lint' -NpmArguments @('run', 'lint')
Invoke-NpmCheck -Name 'Frontend typecheck' -NpmArguments @('run', 'typecheck')
Invoke-NpmCheck -Name 'Responsive integration browser checks' -NpmArguments @(
  'run', 'e2e', '--',
  'e2e/admin-live-preview.spec.ts',
  'e2e/public-forms.spec.ts',
  'e2e/public-theme.spec.ts',
  'e2e/site-and-admin.spec.ts',
  '--workers=1'
)