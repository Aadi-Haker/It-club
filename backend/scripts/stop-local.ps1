[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'local-server-common.ps1')

$backendRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $backendRoot '.venv\Scripts\python.exe'
$markerDirectory = Join-Path $backendRoot '.local-servers'
$portWasExplicit = $PSBoundParameters.ContainsKey('Port')
$markers = @(Get-LocalServerMarkerFiles -Directory $markerDirectory)
if ($portWasExplicit) {
    $markers = @($markers | Where-Object { $_.Name -eq "server-$Port.json" })
}

if ($markers.Count -eq 0) {
    if ($portWasExplicit) {
        $legacyServer = Find-LocalUvicornServer -Port $Port -BackendRoot $backendRoot -PythonPath $venvPython
        if ($legacyServer) {
            $exitCode = Stop-VerifiedLocalServerProcessTree -ProcessId $legacyServer.ProcessId
            if ($exitCode -ne 0) {
                throw "Could not stop the verified IT Club API process $($legacyServer.ProcessId) on port $Port."
            }
            Write-Host "Stopped this project's verified API on explicitly requested port $Port (PID $($legacyServer.ProcessId))."
            exit 0
        }
        Write-Host "No verified IT Club server is running on port $Port; no process was stopped."
    }
    else {
        Write-Host 'No managed IT Club server is recorded; no process was stopped.'
    }
    exit 0
}

foreach ($markerFile in $markers) {
    $server = Read-VerifiedLocalServerMarker -MarkerPath $markerFile.FullName -BackendRoot $backendRoot -PythonPath $venvPython
    if (-not $server) {
        Write-Warning "Skipped unverified or stale marker '$($markerFile.Name)'; no process was stopped."
        continue
    }

    $exitCode = Stop-VerifiedLocalServerProcessTree -ProcessId $server.ProcessId
    if ($exitCode -eq 0) {
        Remove-Item -LiteralPath $markerFile.FullName -Force -ErrorAction SilentlyContinue
        Write-Host "Stopped this project's verified API on port $($server.Port) (PID $($server.ProcessId))."
    }
    else {
        throw "Could not stop the verified IT Club API process $($server.ProcessId) on port $($server.Port)."
    }
}