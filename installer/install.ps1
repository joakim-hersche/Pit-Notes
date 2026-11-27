# Pit Notes - one-click installer.
# Installs per user (no admin): app + its own Python into %LOCALAPPDATA%\iRacingCoach,
# turns on iRacing telemetry recording and creates "Pit Notes" shortcuts.
# The folder keeps its old name "iRacingCoach" on purpose: renaming it would leave existing installs (goals, reports) behind.
# Re-running it updates/repairs the app and keeps goals, settings and reports.
# Your iRacing name is asked for in the dashboard the first time the coach starts (no question here).
param(
    [string]$Dest = (Join-Path $env:LOCALAPPDATA "iRacingCoach"),
    [string]$Name = "",       # optional, for unattended installs: written to my_name.txt (otherwise the dashboard asks)
    [switch]$Unattended,      # no questions, no shortcuts, no app.ini change, no start (used for testing)
    [switch]$NoShortcuts
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$src = Join-Path $PSScriptRoot "app"

function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan }
function Fail($t) {
    Write-Host ""; Write-Host "Setup failed: $t" -ForegroundColor Red
    if (-not $Unattended) { Read-Host "Press Enter to close" | Out-Null }
    exit 1
}

try {
    Write-Host "Pit Notes - Setup" -ForegroundColor Green
    Write-Host "Installs to: $Dest"

    if (-not (Test-Path (Join-Path $src "ibt_coach.py"))) { Fail "the 'app' folder is missing. Unzip the whole zip first." }

    # A running coach locks files: ask it to quit (same as "Quit coach" in its menu), else ask the user.
    function Get-Coach {
        Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='pythonw.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*ibt_coach.py*" -and $_.CommandLine -like "*$Dest*" }
    }
    if (Get-Coach) {
        Write-Host "The coach is running. Stopping it ..."
        try { Invoke-RestMethod -Method Post -Uri "http://localhost:8765/api/quit" -TimeoutSec 5 | Out-Null } catch { }   # old versions have no /api/quit
        for ($i = 0; $i -lt 40 -and (Get-Coach); $i++) { Start-Sleep -Milliseconds 500 }
        if (Get-Coach) {
            if ($Unattended) { Fail "the coach is running from $Dest" }
            Write-Host "The coach is still running. Quit it (Coach menu -> Quit coach, or the tray icon, or close its black window), then press Enter." -ForegroundColor Yellow
            Read-Host | Out-Null
        }
    }

    # ---------------------------------------------------------------- app files
    Step "Copying the app"
    New-Item -ItemType Directory -Force $Dest | Out-Null
    $keep = @("goals.json", "goal_log.jsonl", "coach_settings.json", "race_plan.json", "my_name.txt")
    Get-ChildItem $src -Force | ForEach-Object {
        $target = Join-Path $Dest $_.Name
        if ($keep -contains $_.Name -and (Test-Path $target)) { return }   # keep his own settings on updates
        Copy-Item $_.FullName $target -Recurse -Force
    }
    Remove-Item (Join-Path $Dest "iRacing Coach.exe") -Force -ErrorAction SilentlyContinue   # the program before the rename to Pit Notes

    # ---------------------------------------------------------------- Python
    $py = Join-Path $Dest ".venv\Scripts\python.exe"
    $tools = Join-Path $Dest "tools"
    $uv = Join-Path $tools "uv.exe"
    if (-not (Test-Path $uv)) {
        Step "Downloading the Python installer (uv, ~20 MB)"
        New-Item -ItemType Directory -Force $tools | Out-Null
        $zip = Join-Path $env:TEMP "uv-pitnotes.zip"
        Invoke-WebRequest "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip" -OutFile $zip -UseBasicParsing
        $tmp = Join-Path $env:TEMP "uv-pitnotes"
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        Expand-Archive $zip $tmp -Force
        Copy-Item (Get-ChildItem $tmp -Recurse -Filter uv.exe | Select-Object -First 1).FullName $uv
        Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $Dest "python"
    $env:UV_CACHE_DIR = Join-Path $env:TEMP "uv-cache-pitnotes"
    if (-not (Test-Path $py)) {
        Step "Installing Python 3.12 (private copy, ~30 MB)"
        & $uv venv (Join-Path $Dest ".venv") --python 3.12 --managed-python --quiet
        if ($LASTEXITCODE -ne 0) { Fail "could not create the Python environment" }
    }
    # PySide6 (the in-car overlay windows) is only needed when this copy has the overlay (the public version does not).
    $hasOverlay = Test-Path (Join-Path $Dest "overlay.py")
    Step ("Installing packages (numpy, " + $(if ($hasOverlay) { "PySide6, " } else { "" }) + "pyirsdk ... " + $(if ($hasOverlay) { "~250" } else { "~100" }) + " MB, takes a few minutes)")
    & $uv pip install --python $py -r (Join-Path $Dest "requirements.txt")
    if ($LASTEXITCODE -ne 0) { Fail "package install failed (internet connection?)" }
    Remove-Item $env:UV_CACHE_DIR -Recurse -Force -ErrorAction SilentlyContinue
    & $py -c ("import numpy, yaml, " + $(if ($hasOverlay) { "PySide6, " } else { "" }) + "irsdk; print('Python check OK')")
    if ($LASTEXITCODE -ne 0) { Fail "Python check failed" }

    # ---------------------------------------------------------------- iRacing name
    # Normally asked in the dashboard on the first start (my_name.txt is written there). Only an explicit -Name is written here.
    if ($Name) { [IO.File]::WriteAllText((Join-Path $Dest "my_name.txt"), $Name.Trim()) }

    # ---------------------------------------------------------------- telemetry on
    if (-not $Unattended) {
        Step "Turning on iRacing telemetry recording"
        $irDocs = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "iRacing"
        $ini = Join-Path $irDocs "app.ini"
        # iRacing rewrites app.ini when it closes, so it must not be running while we change it.
        while (Get-Process -Name "iRacingSim64DX11", "iRacingSim64DX12", "iRacingSim64", "iRacingUI" -ErrorAction SilentlyContinue) {
            Write-Host "iRacing is running. Please close iRacing (sim and UI) - waiting..." -ForegroundColor Yellow
            Start-Sleep -Seconds 3
        }
        New-Item -ItemType Directory -Force (Join-Path $irDocs "telemetry") | Out-Null
        # auto-record every session to disk, live data for the overlay, setup inside the files
        $want = [ordered]@{ irsdkEnableDisk = 1; irsdkAutoLogDisk = 1; irsdkEnableMem = 1; irsdkLogSetup = 1 }
        $txt = if (Test-Path $ini) { Get-Content $ini -Raw } else { "" }
        $orig = $txt
        if ($txt -notmatch "(?m)^\[Misc\]") { $txt = $txt.TrimEnd() + "`r`n`r`n[Misc]`r`n" }
        foreach ($k in $want.Keys) {
            if ($txt -match "(?m)^$k=") { $txt = $txt -replace "(?m)^$k=\d+", "$k=$($want[$k])" }
            else { $txt = $txt -replace "(?m)^\[Misc\]\r?\n", "[Misc]`r`n$k=$($want[$k])`r`n" }
        }
        if ($txt -eq $orig) { Write-Host "Already on." }
        else {
            if (Test-Path $ini) { Copy-Item $ini "$ini.bak-coach" -Force }
            [IO.File]::WriteAllText($ini, $txt)
            Write-Host "Telemetry recording is on: every time you get in the car a file is saved to"
            Write-Host "  $irDocs\telemetry"
            if ($orig) { Write-Host "(backup of the old settings: app.ini.bak-coach)" }
        }
    }

    # ---------------------------------------------------------------- shortcuts + uninstall
    if (-not $Unattended -and -not $NoShortcuts) {
        Step "Creating shortcuts"
        $ws = New-Object -ComObject WScript.Shell
        $places = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))
        # An update of a pre-rename install: remove the old "iRacing Coach" icons so there are not two (same folder, same data).
        foreach ($p in $places) {
            foreach ($old in "iRacing Coach.lnk", "iRacing Coach (console).lnk") { Remove-Item (Join-Path $p $old) -Force -ErrorAction SilentlyContinue }
        }
        foreach ($p in $places) {
            $lnk = $ws.CreateShortcut((Join-Path $p "Pit Notes.lnk"))
            $lnk.TargetPath = Join-Path $Dest "Pit Notes.exe"
            $lnk.WorkingDirectory = $Dest
            $lnk.IconLocation = (Join-Path $Dest "coach.ico") + ",0"
            $lnk.Description = "Pit Notes: telemetry coach for iRacing"
            $lnk.Save()
        }
        # Start menu only: the same program with a console window that prints everything (for finding problems)
        $dbg = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath("Programs")) "Pit Notes (console).lnk"))
        $dbg.TargetPath = Join-Path $Dest "Pit Notes.exe"
        $dbg.Arguments = "--console"
        $dbg.WorkingDirectory = $Dest
        $dbg.IconLocation = (Join-Path $Dest "coach.ico") + ",0"
        $dbg.Description = "Pit Notes with a console window (for debugging)"
        $dbg.Save()
    }
    $desk = [Environment]::GetFolderPath("Desktop"); $progs = [Environment]::GetFolderPath("Programs")
    $un = @"
@echo off
echo This removes Pit Notes (app, goals, reports) from $Dest.
echo Your iRacing telemetry files are NOT touched.
choice /m "Uninstall"
if errorlevel 2 exit /b
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri http://localhost:8765/api/quit -TimeoutSec 5 | Out-Null } catch { }"
timeout /t 4 /nobreak >nul
del "$desk\Pit Notes.lnk" 2>nul
del "$progs\Pit Notes.lnk" 2>nul
del "$progs\Pit Notes (console).lnk" 2>nul
del "$desk\iRacing Coach.lnk" 2>nul
del "$progs\iRacing Coach.lnk" 2>nul
del "$progs\iRacing Coach (console).lnk" 2>nul
cd /d "%TEMP%"
rmdir /s /q "$Dest"
echo Done.
pause
"@
    [IO.File]::WriteAllText((Join-Path $Dest "Uninstall.cmd"), $un)

    Write-Host ""
    Write-Host "Installed!  Start it with the 'Pit Notes' icon on the desktop." -ForegroundColor Green
    Write-Host "The first time, the dashboard asks for your iRacing name. Drive a few laps in iRacing, then it shows your sessions."
    if (-not $Unattended) {
        $a = Read-Host "Start Pit Notes now? (Y/n)"
        if ($a -notmatch "^[nN]") { Start-Process (Join-Path $Dest "Pit Notes.exe") -WorkingDirectory $Dest }
    }
    exit 0
}
catch { Fail $_.Exception.Message }
