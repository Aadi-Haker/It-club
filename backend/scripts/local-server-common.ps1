function Get-LocalServerMarkerFiles {
    param([Parameter(Mandatory = $true)][string]$Directory)

    if (-not (Test-Path -LiteralPath $Directory -PathType Container)) { return @() }
    return @(Get-ChildItem -LiteralPath $Directory -Filter 'server-*.json' -File -ErrorAction SilentlyContinue)
}

function Get-LocalProcessById {
    param([int]$ProcessId)

    if ($ProcessId -le 0) { return $null }
    return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
}

function Test-LocalProcessDescendsFrom {
    param(
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][int]$AncestorProcessId
    )

    $current = Get-LocalProcessById -ProcessId $ProcessId
    for ($depth = 0; $depth -lt 20 -and $current; $depth++) {
        if ([int]$current.ProcessId -eq $AncestorProcessId) { return $true }
        $parentId = [int]$current.ParentProcessId
        if ($parentId -le 0 -or $parentId -eq [int]$current.ProcessId) { break }
        $current = Get-LocalProcessById -ProcessId $parentId
    }
    return $false
}

function Get-VerifiedLocalUvicornProcess {
    param(
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][int]$Port,
        [Parameter(Mandatory = $true)][string]$BackendRoot,
        [Parameter(Mandatory = $true)][string]$PythonPath
    )

    $process = Get-LocalProcessById -ProcessId $ProcessId
    if (-not $process -or -not $process.ExecutablePath) { return $null }
    $expectedPython = [System.IO.Path]::GetFullPath($PythonPath)
    if (-not [string]::Equals([System.IO.Path]::GetFullPath($process.ExecutablePath), $expectedPython, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }

    $commandLine = [string]$process.CommandLine
    if ($commandLine -notmatch '(?i)(?:^|\s)-m\s+uvicorn\s+app\.main:app(?:\s|$)') { return $null }
    if ($commandLine -notmatch '(?i)--host\s+127\.0\.0\.1(?:\s|$)' -or $commandLine -notmatch "(?i)--port\s+$Port(?:\s|$)") { return $null }
    return $process
}

function Find-LocalUvicornServer {
    param(
        [Parameter(Mandatory = $true)][int]$Port,
        [Parameter(Mandatory = $true)][string]$BackendRoot,
        [Parameter(Mandatory = $true)][string]$PythonPath
    )

    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
    foreach ($listener in $listeners) {
        $current = Get-LocalProcessById -ProcessId ([int]$listener.OwningProcess)
        for ($depth = 0; $depth -lt 20 -and $current; $depth++) {
            $verified = Get-VerifiedLocalUvicornProcess -ProcessId ([int]$current.ProcessId) -Port $Port -BackendRoot $BackendRoot -PythonPath $PythonPath
            if ($verified) {
                try {
                    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health/live" -TimeoutSec 2 -UseBasicParsing
                    if ([int]$response.StatusCode -eq 200) {
                        return [pscustomobject]@{ Port = $Port; ProcessId = [int]$verified.ProcessId }
                    }
                }
                catch { return $null }
            }
            $parentId = [int]$current.ParentProcessId
            if ($parentId -le 0 -or $parentId -eq [int]$current.ProcessId) { break }
            $current = Get-LocalProcessById -ProcessId $parentId
        }
    }
    return $null
}

function Read-VerifiedLocalServerMarker {
    param(
        [Parameter(Mandatory = $true)][string]$MarkerPath,
        [Parameter(Mandatory = $true)][string]$BackendRoot,
        [Parameter(Mandatory = $true)][string]$PythonPath
    )

    try {
        $marker = [System.IO.File]::ReadAllText($MarkerPath) | ConvertFrom-Json
        $port = [int]$marker.port
        $processId = [int]$marker.process_id
        $expectedRoot = [System.IO.Path]::GetFullPath($BackendRoot).TrimEnd([char]'\')
        $markerRoot = [System.IO.Path]::GetFullPath([string]$marker.backend_root).TrimEnd([char]'\')
        if ($port -lt 1 -or $port -gt 65535 -or $processId -le 0) { return $null }
        if (-not [string]::Equals($markerRoot, $expectedRoot, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
        if (-not (Get-VerifiedLocalUvicornProcess -ProcessId $processId -Port $port -BackendRoot $BackendRoot -PythonPath $PythonPath)) { return $null }

        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
        $ownsListener = $false
        foreach ($listener in $listeners) {
            if (Test-LocalProcessDescendsFrom -ProcessId ([int]$listener.OwningProcess) -AncestorProcessId $processId) {
                $ownsListener = $true
                break
            }
        }
        if (-not $ownsListener) { return $null }
        try {
            $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/health/live" -TimeoutSec 2 -UseBasicParsing
            if ([int]$response.StatusCode -ne 200) { return $null }
        }
        catch { return $null }
        return [pscustomobject]@{ Port = $port; ProcessId = $processId; MarkerPath = $MarkerPath }
    }
    catch { return $null }
}

function Test-LocalPortAvailable {
    param([Parameter(Mandatory = $true)][int]$Port)

    $probe = $null
    try {
        $probe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse('127.0.0.1'), $Port)
        $probe.Start()
        return $true
    }
    catch { return $false }
    finally {
        if ($probe) { $probe.Stop() }
    }
}

function Get-NextAvailableLocalPort {
    param(
        [Parameter(Mandatory = $true)][int]$FirstPort,
        [Parameter(Mandatory = $true)][int]$LastPort
    )

    for ($candidatePort = $FirstPort; $candidatePort -le $LastPort; $candidatePort++) {
        if (Test-LocalPortAvailable -Port $candidatePort) { return $candidatePort }
    }
    return $null
}

function Get-LocalPortOwnerDescription {
    param([Parameter(Mandatory = $true)][int]$Port)

    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
    if ($listeners.Count -eq 0) { return 'Windows reported the port unavailable but did not expose a listening process (it may be excluded or reserved).' }
    $owners = foreach ($listener in $listeners) {
        $process = Get-LocalProcessById -ProcessId ([int]$listener.OwningProcess)
        if (-not $process) {
            "PID $($listener.OwningProcess), process details unavailable"
            continue
        }
        $commandLine = [string]$process.CommandLine
        $commandLine = $commandLine -replace '(?i)(--?(?:password|secret|token|api[-_]?key|database[-_]?url|redis[-_]?url)(?:=|\s+))("[^"]*"|\S+)', '$1[REDACTED]'
        $commandLine = $commandLine -replace '(?i)\b(?:ADMIN_PASSWORD|APP_SECRET|DATABASE_URL|REDIS_URL)=\S+', '[REDACTED]'
        $commandLine = $commandLine -replace '(?i)(^|\s)-(?:e|ec|enc|encodedcommand|encodedarguments|command)\s+("[^"]*"|\S+)', '$1[COMMAND PAYLOAD REDACTED]'
        "PID $($process.ProcessId), process $($process.Name), command line: $commandLine"
    }
    return ($owners -join '; ')
}

function Stop-VerifiedLocalServerProcessTree {
    param([Parameter(Mandatory = $true)][int]$ProcessId)

    & taskkill.exe '/PID' "$ProcessId" '/T' '/F' | Out-Null
    return $LASTEXITCODE
}