[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'local-server-common.ps1')

$backendRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $backendRoot '.env'
$envExamplePath = Join-Path $backendRoot '.env.example'
$venvPython = Join-Path $backendRoot '.venv\Scripts\python.exe'
$markerDirectory = Join-Path $backendRoot '.local-servers'
$portWasExplicit = $PSBoundParameters.ContainsKey('Port')
$requestedPort = if ($portWasExplicit) { $Port } else { 18001 }

function Show-ExecutionRuntimeStatus {
    $dockerCommand = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $dockerCommand) {
        Write-Warning 'Docker CLI is not installed. Install Docker Desktop for Windows from https://docs.docker.com/desktop/setup/install/windows-install/, enable the WSL 2 backend, launch Docker Desktop, wait for "Engine running", then rerun this start script.'
        return
    }

    try {
        $dockerVersion = & $dockerCommand.Source info --format '{{.ServerVersion}}'
        if ($LASTEXITCODE -eq 0) {
            Write-Host "Docker Engine $dockerVersion is available. The Code Lab checks its pinned images and smoke tests before enabling each runtime."
            return
        }
    }
    catch { }

    Write-Warning 'Docker CLI is installed but its engine is not running. Open Docker Desktop from the Windows Start menu, start the Linux-container engine if prompted, wait for "Engine running", verify with docker info, then rerun this start script. No images are downloaded automatically.'
}

function Open-LocalHomepage {
    param([int]$Port)

    Show-ExecutionRuntimeStatus
    $homepageUrl = "http://127.0.0.1:$Port/"
    try {
        Start-Process -FilePath $homepageUrl -ErrorAction Stop | Out-Null
        Write-Host "Opened the IT Club homepage at $homepageUrl"
    }
    catch {
        Write-Warning "The IT Club API is running, but the homepage could not be opened automatically. Open $homepageUrl in your browser."
    }
}

if (Test-Path -LiteralPath $venvPython -PathType Leaf) {
    foreach ($markerFile in @(Get-LocalServerMarkerFiles -Directory $markerDirectory)) {
        $server = Read-VerifiedLocalServerMarker -MarkerPath $markerFile.FullName -BackendRoot $backendRoot -PythonPath $venvPython
        if ($server) {
            if (-not $portWasExplicit -or $server.Port -eq $requestedPort) {
                Write-Host "This project's API is already running at http://127.0.0.1:$($server.Port)/ (PID $($server.ProcessId))."
                Open-LocalHomepage -Port $server.Port
                return
            }
        }
        else {
            Remove-Item -LiteralPath $markerFile.FullName -Force -ErrorAction SilentlyContinue
        }
    }
}

if ($portWasExplicit) {
    $existingProjectServer = Find-LocalUvicornServer -Port $requestedPort -BackendRoot $backendRoot -PythonPath $venvPython
    if ($existingProjectServer) {
        Write-Host "This project's API is already running at http://127.0.0.1:$requestedPort/ (PID $($existingProjectServer.ProcessId))."
        Open-LocalHomepage -Port $requestedPort
        return
    }
}
else {
    for ($candidatePort = 18001; $candidatePort -le 18100; $candidatePort++) {
        $existingProjectServer = Find-LocalUvicornServer -Port $candidatePort -BackendRoot $backendRoot -PythonPath $venvPython
        if ($existingProjectServer) {
            Write-Host "This project's API is already running at http://127.0.0.1:$candidatePort/ (PID $($existingProjectServer.ProcessId))."
            Open-LocalHomepage -Port $candidatePort
            return
        }
    }
}

if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) {
    Copy-Item -LiteralPath $envExamplePath -Destination $envPath
    throw 'Created backend/.env from the example. Set your own ADMIN_USERNAME and ADMIN_PASSWORD there, then run this script again.'
}

$selectedPort = $null
if ($portWasExplicit) {
    if (-not (Test-LocalPortAvailable -Port $requestedPort)) {
        $owner = Get-LocalPortOwnerDescription -Port $requestedPort
        throw "Explicit local port $requestedPort is busy: $owner Choose another port with -Port; no process was stopped."
    }
    $selectedPort = $requestedPort
}
else {
    $selectedPort = Get-NextAvailableLocalPort -FirstPort 18001 -LastPort 18100
    if (-not $selectedPort) {
        throw 'No free local port was found in 18001-18100. Choose a free port explicitly with -Port.'
    }
    if ($selectedPort -eq 18001) {
        Write-Host 'Using the default local API port 18001.'
    }
    else {
        Write-Host "Default port 18001 is busy; selected the next free local port $selectedPort."
    }
}

& (Join-Path $PSScriptRoot 'setup-local.ps1')
if ($LASTEXITCODE -ne 0) {
    throw 'Backend dependency setup failed.'
}

& $venvPython (Join-Path $PSScriptRoot 'ensure_local_env.py') '--port' "$selectedPort"
if ($LASTEXITCODE -ne 0) {
    throw 'Could not synchronize backend/.env and frontend/.env.local with the selected local port.'
}

& $venvPython (Join-Path $PSScriptRoot 'validate_local_env.py')
if ($LASTEXITCODE -ne 0) {
    throw 'Complete ADMIN_USERNAME and ADMIN_PASSWORD in backend/.env; no credential values were displayed.'
}

Push-Location $backendRoot
try {
    & $venvPython '-m' 'alembic' 'upgrade' 'head'
    if ($LASTEXITCODE -ne 0) {
        throw 'Alembic upgrade failed; the existing database was not reset.'
    }
}
finally {
    Pop-Location
}

$markerPath = Join-Path $markerDirectory "server-$selectedPort.json"
New-Item -ItemType Directory -Path $markerDirectory -Force | Out-Null
$arguments = @('-m', 'uvicorn', 'app.main:app', '--reload', '--host', '127.0.0.1', '--port', "$selectedPort", '--no-access-log')
$serverProcess = Start-Process -FilePath $venvPython -ArgumentList $arguments -WorkingDirectory $backendRoot -NoNewWindow -PassThru
$marker = [ordered]@{
    backend_root = [System.IO.Path]::GetFullPath($backendRoot)
    port = $selectedPort
    process_id = $serverProcess.Id
}
[System.IO.File]::WriteAllText($markerPath, ($marker | ConvertTo-Json -Compress))

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $serverProcess.Refresh()
    if ($serverProcess.HasExited) { break }
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$selectedPort/api/health/live" -TimeoutSec 2 -UseBasicParsing
        if ([int]$response.StatusCode -eq 200) {
            $ready = $true
            break
        }
    }
    catch { }
    Start-Sleep -Seconds 1
}

if (-not $ready) {
    $verifiedProcess = Get-VerifiedLocalUvicornProcess -ProcessId $serverProcess.Id -Port $selectedPort -BackendRoot $backendRoot -PythonPath $venvPython
    if ($verifiedProcess) {
        [void](Stop-VerifiedLocalServerProcessTree -ProcessId $serverProcess.Id)
    }
    Remove-Item -LiteralPath $markerPath -Force -ErrorAction SilentlyContinue
    throw "The IT Club API did not become healthy on port $selectedPort. Its managed launcher was stopped; no unrelated process was targeted."
}

Write-Host "IT Club API is ready at http://127.0.0.1:$selectedPort/"
Open-LocalHomepage -Port $selectedPort
Write-Host "Admin login: http://127.0.0.1:$selectedPort/admin/index.html"
Write-Host "Managed server PID: $($serverProcess.Id). Stop it with .\backend\scripts\stop-local.ps1 -Port $selectedPort."