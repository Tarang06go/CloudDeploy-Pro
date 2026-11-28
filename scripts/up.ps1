$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    # Desktop integration supplies docker in Ubuntu when enabled. Use the same
    # engine and Compose project on every invocation to keep the database.
    $ubuntu = @('-d','Ubuntu')
    wsl.exe @ubuntu --exec docker info --format '{{.ServerVersion}}' 2>$null
    $engineReady = $LASTEXITCODE -eq 0
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (!$engineReady -and (Test-Path -LiteralPath $desktop)) {
        if (!(Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)) {
            Start-Process -WindowStyle Hidden -FilePath $desktop
        }
        for ($attempt=0; $attempt -lt 30; $attempt++) {
            wsl.exe @ubuntu --exec docker info --format '{{.ServerVersion}}' 2>$null
            if ($LASTEXITCODE -eq 0) { $engineReady=$true; break }
            Start-Sleep -Seconds 2
        }
        if (!$engineReady) { throw 'Enable Docker Desktop WSL integration for Ubuntu, then rerun the launcher.' }
    }
    if (!$engineReady) {
        wsl.exe -d Ubuntu -u root --exec systemctl start docker
        if ($LASTEXITCODE -ne 0) { throw 'Enable Ubuntu integration in Docker Desktop or start the Ubuntu Docker service.' }
        $ubuntu += @('-u','root')
    }
    # WSL can terminate an idle VM even while systemd services are running.
    # flock allows only one keeper. Terminating Ubuntu releases the lock.
    Start-Process -WindowStyle Hidden -FilePath wsl.exe -ArgumentList '-d Ubuntu --exec flock -n /tmp/clouddeploy-local.keepalive sleep infinity'
    wsl.exe @ubuntu --exec bash scripts/up.sh
    if ($LASTEXITCODE -ne 0) { throw 'CloudDeploy startup failed.' }
} finally { Pop-Location }
