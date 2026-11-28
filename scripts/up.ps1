$ErrorActionPreference = 'Stop'
# PowerShell 7 may promote expected native failures to terminating errors.
# Check native exit codes explicitly in both Windows PowerShell 5.1 and pwsh.
$PSNativeCommandUseErrorActionPreference = $false
function Test-UbuntuDocker {
    # Redirect on Linux. In Windows PowerShell, even redirected native stderr
    # can become a terminating ErrorRecord before the fallback gets to run.
    wsl.exe -d Ubuntu --exec sh -c 'docker info >/dev/null 2>&1'
    return $LASTEXITCODE -eq 0
}
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $user = (wsl.exe -d Ubuntu --exec id -un)
    if ($LASTEXITCODE -ne 0 -or !$user) { throw 'Cannot start the Ubuntu WSL distribution.' }
    $user = $user.Trim()
    if (!(Test-UbuntuDocker)) {
        $unit = wsl.exe -d Ubuntu --exec systemctl show docker.service -p LoadState --value
        if ($unit -eq 'loaded') {
            # Preserve the existing native engine, images, networks and volumes.
            wsl.exe -d Ubuntu -u root --exec systemctl enable --now docker.service
            if ($LASTEXITCODE -ne 0) { throw 'The Ubuntu Docker systemd service could not start.' }
        } else {
            $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
            if (!(Test-Path -LiteralPath $desktop)) { throw 'Ubuntu Docker Engine or Docker Desktop WSL integration is required.' }
            if (!(Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)) {
                Start-Process -WindowStyle Hidden -FilePath $desktop
            }
        }
        for ($attempt = 0; $attempt -lt 45; $attempt++) {
            if (Test-UbuntuDocker) { break }
            $group = wsl.exe -d Ubuntu --exec sh -c 'test -S /var/run/docker.sock && stat -c %G /var/run/docker.sock'
            if ($group -eq 'docker') {
                $groups = wsl.exe -d Ubuntu --exec id -Gn $user
                if (($groups -split ' ') -notcontains 'docker') {
                    wsl.exe -d Ubuntu -u root --exec usermod -aG docker -- $user
                    if ($LASTEXITCODE -ne 0) { throw "Could not grant Docker group access to $user." }
                    continue
                }
            }
            Start-Sleep -Seconds 2
        }
    }
    if (!(Test-UbuntuDocker)) { throw "Docker is unavailable to Ubuntu user $user. Check systemd or Docker Desktop Ubuntu integration." }
    Start-Process -WindowStyle Hidden -FilePath wsl.exe -ArgumentList '-d Ubuntu --exec flock -n /tmp/clouddeploy-local.keepalive sleep infinity'
    wsl.exe -d Ubuntu --exec bash scripts/up.sh
    if ($LASTEXITCODE -ne 0) { throw "CloudDeploy startup failed (exit $LASTEXITCODE)." }
} finally { Pop-Location }
