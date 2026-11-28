# Pit Notes - uninstall.
# Started from Start menu -> Pit Notes -> Uninstall Pit Notes (or Uninstall.cmd in the app folder).
# It: stops Pit Notes, puts iRacing's telemetry setting back (only the settings Setup changed, only if they were not changed
# again since), removes the shortcuts and the app folder, and keeps goals / settings / reports unless asked to delete them.
# It never touches iRacing's telemetry files (.ibt).
# The script deletes the folder it lives in: that works because PowerShell has read the whole script before it runs, and it
# does not run from inside that folder (the shortcut starts it in the temp folder, Uninstall.cmd moves there first).
# Parameters other than -Unattended / -DeleteData exist so a test can run it on a scratch copy, never on a real app.ini.
param(
    [string]$Dest = $PSScriptRoot,                                      # the app folder
    [string]$Ini = "",                                                  # iRacing's app.ini (default: the path Setup recorded, else Documents\iRacing\app.ini)
    [string]$Desktop = [Environment]::GetFolderPath("Desktop"),
    [string]$Programs = [Environment]::GetFolderPath("Programs"),
    [switch]$Unattended,                                                # no questions: keep goals / settings / reports unless -DeleteData
    [switch]$DeleteData,                                                # delete goals, settings and reports too
    [switch]$SkipIRacingCheck,                                          # test only: do not look for a running iRacing
    [switch]$FromTemp                                                   # internal: this is the copy that runs from the temp folder
)
$ErrorActionPreference = "Stop"
$Latin1 = [Text.Encoding]::GetEncoding(28591)
$stepCount = 4
# what Setup writes (install.ps1); the values it turns on
$IniWant = [ordered]@{ irsdkEnableDisk = "1"; irsdkAutoLogDisk = "1"; irsdkEnableMem = "1"; irsdkLogSetup = "1" }
# goals and everything the user made; kept unless he chooses to delete them
$KeepNames = @("goals.json", "goal_log.jsonl", "coach_settings.json", "race_plan.json", "my_name.txt", "reports", "results", "others", "tracks_names")

function Step($n, $t) { Write-Host ""; Write-Host "Step $n of ${stepCount}: $t" -ForegroundColor Cyan }
function Say($t) { Write-Host "  $t" }
function Quit-Early($what, $next) {
    Write-Host ""; Write-Host "Uninstall stopped: $what" -ForegroundColor Red
    if ($next) { Write-Host "What to do: $next" -ForegroundColor Yellow }
    if (-not $Unattended) { Read-Host "Press Enter to close this window" | Out-Null }
    exit 1
}

function Get-IniValue([string]$txt, [string]$k) {
    # iRacing writes "key=1      ; what it does": the value is the part before the ";"
    if ($txt -match "(?m)^$k=([^\r\n]*)") { return ($Matches[1] -split ";", 2)[0].Trim() }
    return $null
}

# What Setup changed, as @{ key = @{ before; set } }, plus the flags. From app_ini_changes.json (written by Setup); for installs
# made before that file existed, from the backup Setup made (app.ini.bak-coach): a setting counts as changed by Setup when the
# backup does not have the wanted value.
function Get-IniRecord([string]$dest, [string]$iniGuess) {
    $r = @{ ini = $iniGuess; added_section = $false; created_file = $false; changed = [ordered]@{}; source = "none" }
    $file = Join-Path $dest "app_ini_changes.json"
    if (Test-Path $file) {
        $j = Get-Content $file -Raw | ConvertFrom-Json
        if ($j.ini) { $r.ini = [string]$j.ini }
        $r.added_section = [bool]$j.added_section; $r.created_file = [bool]$j.created_file; $r.source = "record"
        foreach ($p in $j.changed.PSObject.Properties) { $r.changed[$p.Name] = @{ before = $p.Value.before; set = [string]$p.Value.set } }
        return $r
    }
    $bak = "$($r.ini).bak-coach"
    if (Test-Path $bak) {
        $old = $Latin1.GetString([IO.File]::ReadAllBytes($bak)); $r.source = "backup"
        if ($old -notmatch "(?m)^\[Misc\]") { $r.added_section = $true }
        foreach ($k in $IniWant.Keys) {
            $b = Get-IniValue $old $k
            if ($b -ne $IniWant[$k]) { $r.changed[$k] = @{ before = $b; set = $IniWant[$k] } }
        }
    }
    return $r
}

# Puts back the settings Setup changed. Returns @{ restored = [keys]; kept = [keys changed again since]; touched = bool }.
function Restore-TelemetryIni($rec) {
    $res = @{ restored = @(); kept = @(); touched = $false }
    $ini = $rec.ini
    if (-not (Test-Path $ini)) { return $res }
    $txt = $Latin1.GetString([IO.File]::ReadAllBytes($ini))
    foreach ($k in $rec.changed.Keys) {
        $cur = Get-IniValue $txt $k
        $set = [string]$rec.changed[$k].set; $before = $rec.changed[$k].before
        if ($null -ne $before) { $before = ([string]$before -split ";", 2)[0].Trim() }   # records of the first Setup versions hold the comment too
        if ($null -eq $cur) { continue }                                   # not there any more: nothing to put back
        if ($cur -ne $set) { $res.kept += $k; continue }                   # changed by someone since Setup: leave it
        if ($null -ne $before) { $txt = $txt -replace "(?m)^$k=[^;\r\n]*?(?=[ \t]*(;[^\r\n]*)?\r?`$)", "$k=$before" }   # value only: the comment stays
        else { $txt = $txt -replace "(?m)^$k=[^\r\n]*(\r?\n)?", "" }
        $res.restored += $k
    }
    if ($rec.added_section) { $txt = $txt -replace "(?m)^\[Misc\][ \t]*\r?\n[ \t\r\n]*(?=^\[|\z)", "" }   # the [Misc] heading Setup added, if nothing else lives there now
    if ($res.restored.Count) {
        if ($rec.created_file -and -not $txt.Trim()) { Remove-Item $ini -Force }   # Setup created the file and nothing else is in it
        else { [IO.File]::WriteAllBytes($ini, $Latin1.GetBytes($txt)) }
        $res.touched = $true
    }
    if (-not $res.kept.Count -and (Test-Path "$ini.bak-coach")) { Remove-Item "$ini.bak-coach" -Force }   # the backup has done its job
    return $res
}

# the part below only runs when this file is run (not when a test loads the functions above)
if ($env:PITNOTES_SETUP_FUNCTIONS_ONLY) { return }

try {
    # Run from a copy in the temp folder, because this script lives in the folder it deletes (a running script that deletes itself
    # fails). The copy gets the same parameters; this first process only waits for it.
    if (-not $FromTemp -and $PSCommandPath -and $PSCommandPath.StartsWith($Dest, [StringComparison]::OrdinalIgnoreCase)) {
        $copy = Join-Path $env:TEMP ("Uninstall-PitNotes-" + $PID + ".ps1")
        Copy-Item $PSCommandPath $copy -Force
        $list = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ("`"" + $copy + "`""), "-FromTemp")
        foreach ($k in $PSBoundParameters.Keys) {
            $v = $PSBoundParameters[$k]
            if ($v -is [System.Management.Automation.SwitchParameter]) { if ($v) { $list += "-$k" } } else { $list += "-$k"; $list += ("`"" + $v + "`"") }
        }
        if (-not $PSBoundParameters.ContainsKey("Dest")) { $list += "-Dest"; $list += ("`"" + $Dest + "`"") }
        $p = Start-Process powershell.exe -ArgumentList $list -NoNewWindow -Wait -PassThru
        exit $p.ExitCode
    }
    Write-Host "Pit Notes - Uninstall" -ForegroundColor Green
    if (-not (Test-Path (Join-Path $Dest "ibt_coach.py"))) {
        Quit-Early "$Dest does not look like a Pit Notes folder, so nothing was changed." "Start this from Start menu -> Pit Notes -> Uninstall Pit Notes."
    }
    if (-not $Ini) { $Ini = Join-Path (Join-Path ([Environment]::GetFolderPath("MyDocuments")) "iRacing") "app.ini" }
    $rec = Get-IniRecord $Dest $Ini
    if ($PSBoundParameters.ContainsKey("Ini") -or -not (Test-Path (Join-Path $Dest "app_ini_changes.json"))) { $rec.ini = $Ini }   # an explicit -Ini (tests) beats the recorded path

    Write-Host ""
    Write-Host "This will:"
    Write-Host "  1. Close Pit Notes if it is running."
    Write-Host "  2. Put iRacing's telemetry setting back the way it was before Setup turned it on."
    Write-Host "  3. Remove the desktop icon and the Start menu folder 'Pit Notes'."
    Write-Host "  4. Delete the Pit Notes folder ($Dest) with its own copy of Python."
    Write-Host "It will NOT touch your iRacing telemetry files or iRacing itself."
    $deleteData = [bool]$DeleteData
    if (-not $Unattended) {
        Write-Host ""
        $a = Read-Host "Type y and press Enter to uninstall. Anything else cancels"
        if ($a -notmatch "^[yY]") { Write-Host "Cancelled. Nothing was changed."; Start-Sleep -Seconds 2; exit 0 }
        Write-Host ""
        Write-Host "Your goals, settings and reports are saved in the Pit Notes folder too."
        $a = Read-Host "Press Enter to keep them (handy if you install Pit Notes again), or type n and press Enter to delete them as well"
        $deleteData = $a -match "^[nN]"
    }

    # iRacing rewrites app.ini when it closes, so it must be closed before the setting is put back.
    if ($rec.changed.Count -and (Test-Path $rec.ini) -and -not $SkipIRacingCheck) {
        $names = "iRacingSim64DX11", "iRacingSim64DX12", "iRacingSim64", "iRacingUI"
        if ($Unattended -and (Get-Process -Name $names -ErrorAction SilentlyContinue)) {
            Quit-Early "iRacing is open." "Close iRacing completely, then run Uninstall again."
        }
        $warned = $false
        while (Get-Process -Name $names -ErrorAction SilentlyContinue) {
            if (-not $warned) {
                Write-Host ""
                Write-Host "iRacing is open. Please close it completely (the sim and the iRacing launcher). Uninstall continues by itself as soon as it is closed." -ForegroundColor Yellow
                $warned = $true
            }
            Start-Sleep -Seconds 3
        }
    }

    # ---------------------------------------------------------------- 1. stop
    Step 1 "Closing Pit Notes if it is running"
    function Get-Coach {
        Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='pythonw.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*ibt_coach.py*" -and $_.CommandLine -like "*$Dest*" }
    }
    if (Get-Coach) {
        try { Invoke-RestMethod -Method Post -Uri "http://localhost:8765/api/quit" -TimeoutSec 5 | Out-Null } catch { }
        for ($i = 0; $i -lt 40 -and (Get-Coach); $i++) { Start-Sleep -Milliseconds 500 }
        if (Get-Coach) {
            if ($Unattended) { Quit-Early "Pit Notes is still running." "Quit it (Coach menu, Quit coach) and run Uninstall again." }
            Write-Host "Pit Notes is still running. In the dashboard click Coach (top right), then Quit coach." -ForegroundColor Yellow
            Read-Host "Press Enter here when it is closed" | Out-Null
        }
        Say "Closed."
    } else { Say "It was not running." }

    # ---------------------------------------------------------------- 2. iRacing setting
    Step 2 "Putting iRacing's telemetry setting back"
    $iniNote = ""
    if ($rec.source -eq "none") {
        $iniNote = "No record of a change found, so iRacing's settings file was left as it is. (Telemetry recording stays on in iRacing; that is harmless.)"
        Say $iniNote
    } elseif (-not $rec.changed.Count) {
        $iniNote = "Setup had not changed anything in iRacing's settings (telemetry recording was already on), so nothing to put back."
        Say $iniNote
    } elseif (-not (Test-Path $rec.ini)) {
        $iniNote = "iRacing's settings file ($($rec.ini)) is not there any more, so nothing to put back."
        Say $iniNote
    } else {
        $r = Restore-TelemetryIni $rec
        if ($r.restored.Count) { Say "Done. Put back: $($r.restored -join ', ')." }
        if ($r.kept.Count) { Say "Left as it is, because it was changed again after Setup: $($r.kept -join ', ')." }
        if (-not $r.restored.Count -and -not $r.kept.Count) { Say "Already as it was before Setup. Nothing to change." }
        $iniNote = if ($r.restored.Count) { "Put iRacing's telemetry setting back as it was before Setup." } else { "iRacing's settings file needed no change." }
        if ($r.kept.Count) { $iniNote += " Left alone because you changed them since: $($r.kept -join ', ')." }
    }

    # ---------------------------------------------------------------- 3. shortcuts
    Step 3 "Removing the shortcuts"
    $menu = Join-Path $Programs "Pit Notes"
    foreach ($f in @(
        (Join-Path $Desktop "Pit Notes.lnk"), (Join-Path $Desktop "iRacing Coach.lnk"),
        (Join-Path $Programs "Pit Notes.lnk"), (Join-Path $Programs "Pit Notes (console).lnk"),
        (Join-Path $Programs "iRacing Coach.lnk"), (Join-Path $Programs "iRacing Coach (console).lnk"),
        (Join-Path $menu "Pit Notes.lnk"), (Join-Path $menu "Pit Notes (console).lnk"), (Join-Path $menu "Uninstall Pit Notes.lnk"))) {
        Remove-Item $f -Force -ErrorAction SilentlyContinue
    }
    if ((Test-Path $menu) -and -not (Get-ChildItem $menu -Force)) { Remove-Item $menu -Force -ErrorAction SilentlyContinue }   # only our own, empty folder
    Say "Done."

    # ---------------------------------------------------------------- 4. app folder
    Step 4 "Deleting the Pit Notes folder"
    Set-Location $env:TEMP                                  # never stand inside the folder that is deleted
    $failed = @()
    foreach ($item in Get-ChildItem $Dest -Force) {
        if (-not $deleteData -and $KeepNames -contains $item.Name) { continue }
        $ok = $false
        for ($i = 0; $i -lt 5 -and -not $ok; $i++) {
            try { Remove-Item $item.FullName -Recurse -Force -ErrorAction Stop; $ok = $true } catch { Start-Sleep -Seconds 1 }
        }
        if (-not $ok) { $failed += $item.Name }
    }
    if ((Test-Path $Dest) -and -not (Get-ChildItem $Dest -Force)) { Remove-Item $Dest -Force -ErrorAction SilentlyContinue }   # the folder itself, once it is empty
    if ($failed.Count) {
        Quit-Early "some files could not be deleted ($($failed -join ', ')), probably because Pit Notes or Python is still running." "Restart your PC, then delete this folder by hand: $Dest"
    }
    Say "Done."

    Write-Host ""
    Write-Host "Uninstalled. You can close this window." -ForegroundColor Green
    Write-Host ""
    Write-Host "What was done:"
    Write-Host "  - iRacing: $iniNote"
    Write-Host "  - Removed the desktop icon, the Start menu folder 'Pit Notes' and the app with its Python."
    if ($deleteData) { Write-Host "  - Deleted your goals, settings and reports." }
    elseif (Test-Path $Dest) { Write-Host "  - Kept your goals, settings and reports in $Dest. Install Pit Notes again to continue where you left off, or delete that folder to remove them." }
    Write-Host "  - Not touched: your iRacing telemetry files (.ibt) and iRacing itself."
    if (-not $Unattended) { Read-Host "Press Enter to close this window" | Out-Null }
    if ($FromTemp) { Remove-Item $PSCommandPath -Force -ErrorAction SilentlyContinue }   # the temp copy of this script
    exit 0
}
catch { Quit-Early "something unexpected went wrong ($($_.Exception.Message))." "Run Uninstall again. If it happens again, delete the folder $Dest by hand." }
