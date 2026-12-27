# Pit Notes - install from the command line. Nothing is downloaded through the browser, so Windows shows no
# "Windows protected your PC" box. Paste this one line into PowerShell or the Command Prompt and press Enter:
#
#     powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/joakim-hersche/Pit-Notes/main/installer/get.ps1 | iex"
# (irm alone is not known in the Command Prompt: "'irm' is not recognized")
#
# What it does, in order:
#   1. downloads the Pit Notes source code from GitHub (the same files you see on the project page) into a temporary folder
#   2. builds "Pit Notes.exe" (the small program behind the desktop icon) from installer\Launcher.cs on your own PC,
#      with the compiler that is part of Windows (installer\build.ps1 -StageOnly)
#   3. runs installer\install.ps1: exactly the steps Setup.exe runs (own Python, packages, iRacing telemetry setting, shortcuts)
#
# To look before installing, type this first:   $env:PITNOTES_LOOK_ONLY = 1
# Then steps 1 and 2 run, the folder is shown, and nothing is installed.
# $env:PITNOTES_SOURCE can point to another source zip (a fork, or a zip on your disk).
#
# The whole script is one block and never calls "exit": pasted into PowerShell, "exit" would close your window.
& {
    $ErrorActionPreference = "Stop"
    $ProgressPreference = "SilentlyContinue"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $source = if ($env:PITNOTES_SOURCE) { $env:PITNOTES_SOURCE } else { "https://github.com/joakim-hersche/Pit-Notes/archive/refs/heads/main.zip" }
    $work = Join-Path $env:TEMP ("pit-notes-get-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    $ps = Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe"
    function Stop-Here($what, $next) {
        Write-Host ""; Write-Host "Pit Notes was not installed: $what" -ForegroundColor Red
        Write-Host "What to do: $next" -ForegroundColor Yellow
    }

    Write-Host "Pit Notes - install from the command line" -ForegroundColor Green
    Write-Host "Getting the Pit Notes code from GitHub (about 5 MB) ..."
    try {
        New-Item -ItemType Directory -Force $work | Out-Null
        $zip = Join-Path $work "source.zip"
        if (Test-Path $source) { Copy-Item $source $zip } else { Invoke-WebRequest $source -OutFile $zip -UseBasicParsing }
        Expand-Archive $zip (Join-Path $work "source") -Force
    } catch {
        Stop-Here "the download did not work ($($_.Exception.Message))." "Check your internet connection (and that a VPN or firewall is not blocking github.com), then paste the line again."
        return
    }
    # a GitHub zip holds one top folder (Pit-Notes-main); find the project by its build script
    $build = Get-ChildItem (Join-Path $work "source") -Recurse -Filter build.ps1 | Where-Object { $_.Directory.Name -eq "installer" } | Select-Object -First 1
    if (-not $build) { Stop-Here "the downloaded files are not Pit Notes (installer\build.ps1 is missing)." "Paste the line from the Pit Notes page again."; return }

    Write-Host "Building 'Pit Notes.exe' on this PC from its source code (a few seconds) ..."
    $setup = Join-Path $work "setup"
    & $ps -NoProfile -ExecutionPolicy Bypass -File $build.FullName -StageOnly $setup
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $setup "install.ps1"))) {
        Stop-Here "'Pit Notes.exe' could not be built." "Open an issue on the Pit Notes page and paste the lines above."
        return
    }
    if ($env:PITNOTES_LOOK_ONLY) {
        Write-Host ""
        Write-Host "Nothing was installed (PITNOTES_LOOK_ONLY is set). The files that would be installed are in:"
        Write-Host "  $setup"
        Write-Host "install.ps1 in that folder is the script that installs; you can read it in Notepad."
        return
    }
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup "install.ps1") -Web
    if ($LASTEXITCODE -eq 0) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }   # only our own temporary folder
}
