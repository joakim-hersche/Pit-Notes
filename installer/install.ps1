# Pit Notes - one-click installer.
# Installs per user (no admin): app + its own Python into %LOCALAPPDATA%\iRacingCoach,
# turns on iRacing telemetry recording and creates "Pit Notes" shortcuts (desktop icon + Start menu folder "Pit Notes").
# The folder keeps its old name "iRacingCoach" on purpose: renaming it would leave existing installs (goals, reports) behind.
# Re-running it updates/repairs the app and keeps goals, settings and reports.
# Your iRacing name is asked for in the dashboard the first time the coach starts (no question here).
# Uninstall.ps1 (copied into the app folder) removes everything again and puts iRacing's setting back; the record of what
# Setup changed in app.ini is app_ini_changes.json in the app folder (Uninstall.ps1 reads it).
# Every line the user sees is written for people who have never opened a terminal: say what happens, how long it takes,
# and for every failure what to do next.
param(
    [string]$Dest = "",       # empty: the copy that is already on this PC (Find-Install), else %LOCALAPPDATA%\iRacingCoach
    [string]$Name = "",       # optional, for unattended installs: written to my_name.txt (otherwise the dashboard asks)
    [switch]$Unattended,      # no questions, no shortcuts, no app.ini change, no start (used for testing)
    [switch]$NoShortcuts,
    [switch]$Web              # started by get.ps1 (the one-line install), not by Setup.exe: only changes the wording
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$src = Join-Path $PSScriptRoot "app"
$team = Test-Path (Join-Path $src "team.json")     # the team version: also needs Git and access to the private repository
$stepCount = if ($team) { 6 } else { 5 }
# what the user starts again after a failure, used in every "what to do" line
$again = if ($Web) { "the install line" } else { "Setup.exe" }
$RunAgain = if ($Web) { "Paste the install line again." } else { "Run Setup.exe again." }

function Step($n, $t) { Write-Host ""; Write-Host "Step $n of ${stepCount}: $t" -ForegroundColor Cyan }
function Say($t) { Write-Host "  $t" }
# what = what went wrong, in plain words; next = what the user should do now
function Fail($what, $next) {
    Write-Host ""; Write-Host "Setup stopped: $what" -ForegroundColor Red
    if ($next) { Write-Host "What to do: $next" -ForegroundColor Yellow }
    Write-Host "You can run $again again at any time. It continues where it stopped and does not install anything twice."
    if (-not $Unattended) { Read-Host "Press Enter to close this window" | Out-Null }
    exit 1
}

# ---- iRacing's app.ini: the four telemetry settings Setup turns on, and a record of what they were before.
# The record (app_ini_changes.json) lets Uninstall put back exactly these settings and nothing else.
# app.ini is read and written byte for byte (Latin-1), so characters in other settings are never altered.
$IniWant = [ordered]@{ irsdkEnableDisk = 1; irsdkAutoLogDisk = 1; irsdkEnableMem = 1; irsdkLogSetup = 1 }
$Latin1 = [Text.Encoding]::GetEncoding(28591)

function Set-TelemetryIni([string]$ini, [string]$recordFile) {
    # Returns $true when the file was changed, $false when the settings were already on.
    $rec = @{ ini = $ini; added_section = $false; created_file = $false; changed = [ordered]@{} }
    if (Test-Path $recordFile) {          # an earlier Setup already changed some: keep what they were BEFORE any change
        $j = Get-Content $recordFile -Raw | ConvertFrom-Json
        $rec.added_section = [bool]$j.added_section; $rec.created_file = [bool]$j.created_file
        foreach ($p in $j.changed.PSObject.Properties) { $rec.changed[$p.Name] = @{ before = $p.Value.before; set = $p.Value.set } }
    }
    $exists = Test-Path $ini
    $txt = if ($exists) { $Latin1.GetString([IO.File]::ReadAllBytes($ini)) } else { "" }
    $orig = $txt
    if (-not $exists) { $rec.created_file = $true }
    if ($txt -notmatch "(?m)^\[Misc\]") {
        $txt = $(if ($txt.Trim()) { $txt.TrimEnd() + "`r`n`r`n" } else { "" }) + "[Misc]`r`n"; $rec.added_section = $true
    }
    foreach ($k in $IniWant.Keys) {
        $v = "$($IniWant[$k])"
        # iRacing writes "key=1      ; what it does": the value is the part before the ";" and the comment stays where it is
        $cur = if ($txt -match "(?m)^$k=([^\r\n]*)") { ($Matches[1] -split ";", 2)[0].Trim() } else { $null }
        if ($cur -eq $v) { continue }     # already on (maybe before Setup ever ran): not ours, never recorded
        if ($null -ne $cur) { $txt = $txt -replace "(?m)^$k=[^;\r\n]*?(?=[ \t]*(;[^\r\n]*)?\r?`$)", "$k=$v" }
        else { $txt = $txt -replace "(?m)^\[Misc\]\r?\n", "[Misc]`r`n$k=$v`r`n" }
        if (-not $rec.changed.Contains($k)) { $rec.changed[$k] = @{ before = $cur; set = $v } }
    }
    if ($txt -eq $orig) { return $false }
    if ($exists -and -not (Test-Path "$ini.bak-coach")) { Copy-Item $ini "$ini.bak-coach" -Force }
    [IO.File]::WriteAllBytes($ini, $Latin1.GetBytes($txt))
    [IO.File]::WriteAllText($recordFile, ($rec | ConvertTo-Json -Depth 5))
    return $true
}

# ---- copies of Pit Notes that are already on this PC, the one in use first: running, then the shortcuts, then the usual folder.
# Without this an install in another folder was missed: two copies, two sets of goals, and both want the same port.
function Find-Install([string[]]$lnkDirs, [string]$usual, [string[]]$running) {
    $c = @($running)
    $ws = New-Object -ComObject WScript.Shell
    foreach ($d in $lnkDirs) {
        foreach ($n in "Pit Notes.lnk", "iRacing Coach.lnk") {
            $l = Join-Path $d $n
            if (Test-Path -LiteralPath $l) { $t = $ws.CreateShortcut($l).TargetPath; if ($t) { $c += Split-Path $t -Parent } }
        }
    }
    $c += $usual
    $seen = @{}
    foreach ($p in $c) {
        if (-not $p) { continue }
        $k = $p.TrimEnd('\').ToLower()
        # a real install has its own Python; the project folder (devtools\src) is never updated by Setup
        if (-not $seen[$k] -and (Test-Path -LiteralPath (Join-Path $p "ibt_coach.py")) -and (Test-Path -LiteralPath (Join-Path $p ".venv")) -and -not (Test-Path -LiteralPath (Join-Path $p "devtools\src"))) {
            $seen[$k] = $true; $p.TrimEnd('\')
        }
    }
}
# folders of the running copies, from their command lines:  "...pythonw.exe" "C:\...\ibt_coach.py"
function Get-CoachFolder([string]$cmd) { if ($cmd -match '([A-Za-z]:\\[^":]*?)\\ibt_coach\.py') { $Matches[1] } }

# the part below only runs when this file is run (not when a test loads the functions above)
if ($env:PITNOTES_SETUP_FUNCTIONS_ONLY) { return }

try {
    $others = @()
    if (-not $Dest) {
        $run = @(Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='pythonw.exe'" -ErrorAction SilentlyContinue | ForEach-Object { Get-CoachFolder $_.CommandLine })
        $progs0 = [Environment]::GetFolderPath("Programs")
        $usual = Join-Path $env:LOCALAPPDATA "iRacingCoach"
        $have = @(Find-Install @([Environment]::GetFolderPath("Desktop"), (Join-Path $progs0 "Pit Notes"), $progs0) $usual $run)
        $Dest = if ($have.Count) { $have[0] } else { $usual }
        $others = @($have | Select-Object -Skip 1)
    }
    Write-Host "Pit Notes - Setup" -ForegroundColor Green
    Write-Host "This installs Pit Notes for your Windows account only. It does not need administrator rights."
    Write-Host "It takes about 5 minutes and needs an internet connection. Folder: $Dest"
    Write-Host "Leave this window open until it says 'Installed'."

    if (-not (Test-Path (Join-Path $src "ibt_coach.py"))) {
        Fail "Setup cannot find its files (the 'app' folder next to it)." "You probably started Setup.exe from inside the zip file. Close this window, right-click the zip, choose Extract All..., and start Setup.exe from the new folder."
    }

    if (Test-Path (Join-Path $Dest "ibt_coach.py")) { Write-Host "Pit Notes is already on this PC. Setup updates that copy; your goals, settings and reports stay." }
    if ($others.Count) {
        Write-Host "There is also an older copy in: $($others -join ', ')" -ForegroundColor Yellow
        Write-Host "Setup leaves it alone. Once the updated one works, you can delete that folder." -ForegroundColor Yellow
    }
    # the public version over the full one: never by accident (overlays and the Update button go), but on request.
    # The parts the public version does not have are removed then: left behind, they would run with newer files around them.
    $extra = @("overlay.py", "planner.py", "race_planner.html", "others.py", "results.py", "teamsync.py", "phone.py", "team.json", "team_state.json", "VERSION")
    $switch = $false
    if ((Test-Path (Join-Path $Dest "overlay.py")) -and -not (Test-Path (Join-Path $src "overlay.py"))) {
        Write-Host ""
        Write-Host "This PC has the team version of Pit Notes. This is the public version: it has no overlays in the car, no race planner and no shared laps." -ForegroundColor Yellow
        Write-Host "Your sessions, goals and settings stay either way."
        $a = if ($Unattended) { "" } else { Read-Host "Type public and press Enter to switch to the public version, or just press Enter to change nothing" }
        if ($a.Trim() -ne "public") {
            Write-Host "Nothing was changed. To update the team version, click Update app in Pit Notes, or run Setup.exe from your teammate's zip." -ForegroundColor Yellow
            exit 0
        }
        $switch = $true
    }

    # A running coach locks files: ask it to quit (same as "Quit coach" in its menu), else ask the user.
    function Get-Coach {
        Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='pythonw.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*ibt_coach.py*" -and (-not $Unattended -or $_.CommandLine -like "*$Dest*") }   # any copy: they share one port
    }
    if (Get-Coach) {
        Write-Host ""
        Write-Host "Pit Notes is running. Stopping it so it can be updated ..."
        try { Invoke-RestMethod -Method Post -Uri "http://localhost:8765/api/quit" -TimeoutSec 5 | Out-Null } catch { }   # old versions have no /api/quit
        for ($i = 0; $i -lt 40 -and (Get-Coach); $i++) { Start-Sleep -Milliseconds 500 }
        if (Get-Coach) {
            if ($Unattended) { Fail "Pit Notes is still running from $Dest." "Quit it and run Setup again." }
            Write-Host "Pit Notes is still running. In the dashboard click Coach (top right), then Quit coach. Or close its black window." -ForegroundColor Yellow
            Read-Host "Press Enter here when it is closed" | Out-Null
        }
    }

    # ---------------------------------------------------------------- app files
    Step 1 "Copying Pit Notes into its own folder (a few seconds)"
    New-Item -ItemType Directory -Force $Dest | Out-Null
    $keep = @("goals.json", "goal_log.jsonl", "coach_settings.json", "race_plan.json", "my_name.txt", "telemetry_folder.txt")
    Get-ChildItem $src -Force | ForEach-Object {
        $target = Join-Path $Dest $_.Name
        if ($keep -contains $_.Name -and (Test-Path $target)) { return }   # keep his own settings on updates
        Copy-Item $_.FullName $target -Recurse -Force
    }
    if (-not (Test-Path (Join-Path $src "VERSION"))) { Remove-Item (Join-Path $Dest "VERSION") -Force -ErrorAction SilentlyContinue }   # else Update would think these files are the published ones
    if ($switch) { foreach ($n in $extra) { Remove-Item (Join-Path $Dest $n) -Force -ErrorAction SilentlyContinue } }
    Remove-Item (Join-Path $Dest "iRacing Coach.exe") -Force -ErrorAction SilentlyContinue   # the program before the rename to Pit Notes
    Say "Done. Your goals, settings and reports from an earlier install (if any) were not touched."

    # ---------------------------------------------------------------- Python
    $py = Join-Path $Dest ".venv\Scripts\python.exe"
    $tools = Join-Path $Dest "tools"
    $uv = Join-Path $tools "uv.exe"
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $Dest "python"
    $env:UV_CACHE_DIR = Join-Path $env:TEMP "uv-cache-pitnotes"
    $pyFresh = -not (Test-Path $py)
    if ($pyFresh) {
        Step 2 "Downloading Python for Pit Notes (about 50 MB, 1-2 minutes)"
        Say "Pit Notes needs Python to run. This is its own copy: it is kept inside the Pit Notes folder and nothing else on your PC uses it."
        if (-not (Test-Path $uv)) {
            Say "First a small helper program called uv (about 20 MB) from github.com/astral-sh/uv ..."
            New-Item -ItemType Directory -Force $tools | Out-Null
            try {
                $zip = Join-Path $env:TEMP "uv-pitnotes.zip"
                Invoke-WebRequest "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip" -OutFile $zip -UseBasicParsing
                $tmp = Join-Path $env:TEMP "uv-pitnotes"
                Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
                Expand-Archive $zip $tmp -Force
                Copy-Item (Get-ChildItem $tmp -Recurse -Filter uv.exe | Select-Object -First 1).FullName $uv
                Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
            } catch {
                Fail "the download from github.com did not work ($($_.Exception.Message))." "Check your internet connection (and that a VPN or firewall is not blocking github.com), then run $again again."
            }
        }
        Say "Then Python 3.12 itself (about 30 MB, also from github.com/astral-sh) ..."
        & $uv venv (Join-Path $Dest ".venv") --python 3.12 --managed-python --quiet
        if ($LASTEXITCODE -ne 0) { Fail "Python could not be set up." "Check your internet connection, then run $again again. If it keeps failing, open an issue on the Pit Notes page and paste the lines above." }
        Say "Done."
    } else {
        Step 2 "Python for Pit Notes is already there. Nothing to download."
    }

    # PySide6 (the in-car overlay windows) is only needed when this copy has the overlay (the public version does not).
    $hasOverlay = Test-Path (Join-Path $Dest "overlay.py")
    $sizeTxt = if ($hasOverlay) { "about 250 MB" } else { "about 100 MB" }
    Step 3 "Installing the add-on packages Pit Notes needs ($sizeTxt, 2-5 minutes)"
    Say "numpy, scipy, plotly and a few others, from pypi.org (the official Python package site). This can look quiet for a while."
    & $uv pip install --python $py -r (Join-Path $Dest "requirements.txt") --quiet
    if ($LASTEXITCODE -ne 0) { Fail "the packages could not be installed." "Check your internet connection, then run $again again. If it keeps failing, open an issue on the Pit Notes page and paste the lines above." }
    Remove-Item $env:UV_CACHE_DIR -Recurse -Force -ErrorAction SilentlyContinue
    & $py -c ("import numpy, yaml, " + $(if ($hasOverlay) { "PySide6, " } else { "" }) + "irsdk")
    if ($LASTEXITCODE -ne 0) { Fail "the check of the installed packages failed." "$RunAgain If it fails again, open an issue on the Pit Notes page and paste the lines above." }
    Say "Done. The packages work."

    # ---------------------------------------------------------------- iRacing name
    # Normally asked in the dashboard on the first start (my_name.txt is written there). Only an explicit -Name is written here.
    if ($Name) { [IO.File]::WriteAllText((Join-Path $Dest "my_name.txt"), $Name.Trim()) }

    # ---------------------------------------------------------------- telemetry on
    $iniChanged = $false; $iniNote = "Not changed."
    $irDocs = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "iRacing"
    try {   # the folder iRacing really uses: Documents may have been moved (OneDrive, other drive)
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $r = (& $py (Join-Path $Dest "telfolders.py") --iracing 2>$null | Select-Object -First 1)
        if ($r) { $irDocs = $r.Trim() }
    } catch { }
    $ini = Join-Path $irDocs "app.ini"
    if (-not $Unattended) {
        Step 4 "Turning on telemetry recording in iRacing (a few seconds)"
        Say "A telemetry file is what iRacing records of your drive: speed, brake, throttle and so on. Pit Notes reads these files."
        Say "iRacing only saves them when a setting in its settings file ($ini) is on. Setup switches that setting on."
        Say "Nothing else in that file is touched. Uninstall Pit Notes puts the setting back the way it was."
        # iRacing rewrites app.ini when it closes, so it must not be running while we change it.
        $warned = $false
        while (Get-Process -Name "iRacingSim64DX11", "iRacingSim64DX12", "iRacingSim64", "iRacingUI" -ErrorAction SilentlyContinue) {
            if (-not $warned) {
                Write-Host "iRacing is open. Please close it completely (the sim and the iRacing launcher). Setup continues by itself as soon as it is closed." -ForegroundColor Yellow
                $warned = $true
            }
            Start-Sleep -Seconds 3
        }
        $iniError = $null
        try {
            New-Item -ItemType Directory -Force (Join-Path $irDocs "telemetry") | Out-Null
            $iniChanged = Set-TelemetryIni $ini (Join-Path $Dest "app_ini_changes.json")
        } catch { $iniError = $_.Exception.Message }   # e.g. Windows' ransomware protection blocks Documents: Pit Notes itself still works
        if ($iniError) {
            Write-Host "  Windows did not let Setup change iRacing's settings ($iniError)." -ForegroundColor Yellow
            Write-Host "  Pit Notes is installed anyway. What to do: in iRacing, press Alt+L when you are in the car. That records your drive." -ForegroundColor Yellow
            Say "To make it permanent: open $ini in Notepad, set irsdkEnableDisk=1 and irsdkAutoLogDisk=1, and save (iRacing closed)."
            $iniNote = "NOT changed: Windows blocked it. Press Alt+L in the car to record, or see step 4 above."
        } elseif ($iniChanged) {
            Say "Done. Telemetry recording is on. Every time you get in the car, iRacing now saves a file in:"
            Say "  $irDocs\telemetry"
            if (Test-Path "$ini.bak-coach") { Say "A copy of your old iRacing settings file was saved next to it as app.ini.bak-coach, just in case." }
            $iniNote = "Turned on telemetry recording (one change in $ini; uninstall puts it back)."
        } else {
            Say "Telemetry recording was already on. Nothing changed."
            $iniNote = "Telemetry recording was already on; nothing changed."
        }
    } else {
        Step 4 "Skipped (unattended run): iRacing is left alone"
    }

    # ---------------------------------------------------------------- shortcuts + uninstall
    $desk = [Environment]::GetFolderPath("Desktop"); $progs = [Environment]::GetFolderPath("Programs")
    $menu = Join-Path $progs "Pit Notes"; $exe = Join-Path $Dest "Pit Notes.exe"
    if (-not $Unattended -and -not $NoShortcuts) {
        Step 5 "Creating the shortcuts (a few seconds)"
        $ws = New-Object -ComObject WScript.Shell
        # An update of an older install: remove the old "iRacing Coach" icons and the loose Start menu entries of the first
        # versions, so there are not two sets (same folder, same data).
        foreach ($p in @($desk, $progs)) {
            foreach ($old in "iRacing Coach.lnk", "iRacing Coach (console).lnk") { Remove-Item (Join-Path $p $old) -Force -ErrorAction SilentlyContinue }
        }
        foreach ($old in "Pit Notes.lnk", "Pit Notes (console).lnk") { Remove-Item (Join-Path $progs $old) -Force -ErrorAction SilentlyContinue }
        New-Item -ItemType Directory -Force $menu | Out-Null
        $ico = (Join-Path $Dest "coach.ico") + ",0"
        function New-Lnk($path, $target, $args2, $desc) {
            $l = $ws.CreateShortcut($path)
            $l.TargetPath = $target; $l.Arguments = $args2; $l.Description = $desc; $l.IconLocation = $ico
            $l.WorkingDirectory = if ($target -like "*powershell.exe") { $env:TEMP } else { $Dest }   # Uninstall must not run inside the folder it deletes
            $l.Save()
        }
        New-Lnk (Join-Path $desk "Pit Notes.lnk") $exe "" "Pit Notes: telemetry coach for iRacing"
        New-Lnk (Join-Path $menu "Pit Notes.lnk") $exe "" "Pit Notes: telemetry coach for iRacing"
        # the same program with a console window that prints everything (for finding problems)
        New-Lnk (Join-Path $menu "Pit Notes (console).lnk") $exe "--console" "Pit Notes with a window that shows what it is doing (for finding problems)"
        $psExe = Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe"
        New-Lnk (Join-Path $menu "Uninstall Pit Notes.lnk") $psExe ('-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Dest "Uninstall.ps1") + '"') "Remove Pit Notes and put iRacing's telemetry setting back"
        Say "Done. A 'Pit Notes' icon is on your desktop, and the Start menu has a folder 'Pit Notes' with Pit Notes, Pit Notes (console) and Uninstall Pit Notes."
    } else {
        Step 5 "Skipped (unattended run or -NoShortcuts): no shortcuts created"
    }
    # ---------------------------------------------------------------- team version: Git + access to the private repository
    $teamNote = $null
    if ($team -and $Unattended) { Step 6 "Skipped (unattended run): no connection check" }
    elseif ($team) {
        Step 6 "Connecting to the team repository (1-3 minutes the first time)"
        Say "Pit Notes shares laps with your teammate, and gets its updates, through a private GitHub page. That needs a program called Git."
        $sync = Join-Path $Dest "teamsync.py"
        & $py $sync --has-git | Out-Null
        if ($LASTEXITCODE -ne 0) {
            $a = Read-Host "  Git is not on this PC. Press Enter to install it now (free, from git-scm.com, open-source license), or type n to skip"
            if ($a -notmatch "^[nN]") {
                if (Get-Command winget -ErrorAction SilentlyContinue) {
                    Say "Installing Git. Windows may ask for permission; choose Yes. This can take a few minutes ..."
                    & winget install --id Git.Git -e --source winget --silent --accept-source-agreements --accept-package-agreements | Out-Null
                }
                & $py $sync --has-git | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    Say "Please install it by hand: the download page opens now. Run the file, keep all answers as they are, then come back here."
                    Start-Process "https://git-scm.com/download/win"
                    Read-Host "  Press Enter here when Git is installed" | Out-Null
                }
            }
        }
        & $py $sync --has-git | Out-Null
        if ($LASTEXITCODE -ne 0) {
            $teamNote = "NOT connected: Git is missing. Install it from git-scm.com (all default answers), then click Update app in Pit Notes."
        } else {
            Say "Checking the connection. If a GitHub sign-in window opens, sign in with the account that was invited."
            $acc = if ("$env:PITNOTES_USER" -match '^[A-Za-z0-9-]{1,39}$') { @("--account", "$env:PITNOTES_USER") } else { @() }   # from team.ps1
            $res = (& $py $sync --check @acc | Select-Object -Last 1)
            while ($LASTEXITCODE -eq 2) {      # 2 = GitHub answered, but this account has no access
                Write-Host "  $($res -replace '^ERROR ', '')" -ForegroundColor Yellow
                $u = (Read-Host "  Type the GitHub user name that was invited and press Enter, or just press Enter to skip").Trim()
                if (-not $u) { break }
                $res = (& $py $sync --check --account $u | Select-Object -Last 1)
            }
            if ($LASTEXITCODE -eq 0) { $teamNote = "connected. Click Update app in Pit Notes once; after that laps are shared by themselves."; Say "Done. The connection works." }
            else { $teamNote = "NOT connected ($($res -replace '^ERROR ', '')) Click Update app in Pit Notes to try again." }
        }
        if ($teamNote -like "NOT*") { Write-Host "  Team repository: $teamNote" -ForegroundColor Yellow; Say "Pit Notes itself works without it." }
    }

    # Uninstall.cmd: the same uninstaller for people who open the folder by hand (the Start menu entry is the normal way).
    # It does not run Uninstall.ps1 from inside the folder: cmd first moves to the temp folder, because a folder that is the
    # current folder of a running program can not be deleted.
    $un = "@echo off`r`nset `"HERE=%~dp0`"`r`ncd /d `"%TEMP%`"`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%HERE%Uninstall.ps1`" & exit /b`r`n"
    [IO.File]::WriteAllText((Join-Path $Dest "Uninstall.cmd"), $un)

    Write-Host ""
    Write-Host "Installed." -ForegroundColor Green
    Write-Host ""
    Write-Host "What Setup did:"
    Write-Host "  - Put Pit Notes in $Dest, with its own copy of Python that nothing else uses."
    Write-Host "  - iRacing: $iniNote"
    if (-not $Unattended -and -not $NoShortcuts) { Write-Host "  - Shortcuts: desktop icon 'Pit Notes'; Start menu folder 'Pit Notes' (Pit Notes, Pit Notes (console), Uninstall Pit Notes)." }
    if ($teamNote) { Write-Host "  - Team repository: $teamNote" }
    Write-Host "Nothing from your telemetry was sent anywhere. Setup only downloaded Python and packages (github.com, pypi.org)."
    Write-Host ""
    Write-Host "Next: start Pit Notes from the desktop icon. The first time, it opens a page that asks for your iRacing name."
    Write-Host "Then drive 5 or more clean laps in iRacing and get out of the car. The session shows up by itself about a minute later."
    if (-not $Unattended) {
        Write-Host ""
        $a = Read-Host "Press Enter to start Pit Notes now, or type n and press Enter to finish without starting"
        Write-Host ""
        Write-Host "Installed. You can close this window." -ForegroundColor Green
        if ($a -notmatch "^[nN]") {
            Start-Process $exe -WorkingDirectory $Dest
            Write-Host "Pit Notes is starting; its page opens in a moment. (This window closes by itself.)"
            Start-Sleep -Seconds 6
        } else {
            Write-Host "Start Pit Notes any time from the desktop icon."
            Read-Host "Press Enter to close this window" | Out-Null
        }
    }
    exit 0
}
catch { Fail "something unexpected went wrong ($($_.Exception.Message))." "$RunAgain If it happens again, open an issue on the Pit Notes page and paste this window's text." }
