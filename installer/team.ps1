# Pit Notes - install the TEAM version from your team's private GitHub repository. Paste into PowerShell or the Command Prompt:
#
#     powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Item env:PITNOTES_TEAM <owner>/<repository>; Set-Item env:PITNOTES_USER <your GitHub name>; irm https://raw.githubusercontent.com/joakim-hersche/Pit-Notes/main/installer/team.ps1 | iex"
#
# 1. makes sure Git is on this PC (asks before installing it)
# 2. gets the app from the private repository; a GitHub sign-in window opens the first time
# 3. runs the install.ps1 from there: it updates the Pit Notes that is already on this PC, also the public version
# $env:PITNOTES_LOOK_ONLY = 1 stops before step 3 and shows the folder.
# One block without "exit": pasted into PowerShell, "exit" would close the window.
& {
    $ErrorActionPreference = "Stop"
    $ps = Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe"
    $repo = "$env:PITNOTES_TEAM".Trim(); $user = "$env:PITNOTES_USER".Trim()
    function Stop-Here($what, $next) {
        Write-Host ""; Write-Host "The team version was not installed: $what" -ForegroundColor Red
        Write-Host "What to do: $next" -ForegroundColor Yellow
        Write-Host "The Pit Notes on this PC was not changed."
    }
    function Find-Git {
        $c = Get-Command git.exe -ErrorAction SilentlyContinue
        if ($c) { return $c.Source }
        foreach ($p in "$env:ProgramFiles\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe") { if (Test-Path $p) { return $p } }   # just installed: not on the PATH of this window yet
    }
    Write-Host "Pit Notes - team version" -ForegroundColor Green
    if ($repo -notmatch '^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$' -or ($user -and $user -notmatch '^[A-Za-z0-9-]{1,39}$')) {
        Stop-Here "the line is not complete." "Copy the whole line your teammate sent you and paste it again."; return
    }

    # ---- Git
    Write-Host ""; Write-Host "1 of 3: Git (the program that gets the files from GitHub)" -ForegroundColor Cyan
    $git = Find-Git
    if (-not $git) {
        $a = Read-Host "  Git is not on this PC. Press Enter to install it now (free, from git-scm.com, open-source license), or type n to stop"
        if ($a -match '^[nN]') { Stop-Here "Git is needed." "Paste the line again when you want to install it."; return }
        if (Get-Command winget -ErrorAction SilentlyContinue) {
            Write-Host "  Installing Git. Windows may ask for permission; choose Yes. This can take a few minutes ..."
            & winget install --id Git.Git -e --source winget --silent --accept-source-agreements --accept-package-agreements | Out-Null
            $git = Find-Git
        }
        if (-not $git) {
            Write-Host "  Please install it by hand: the download page opens now. Run the file, keep all answers as they are, then come back here."
            Start-Process "https://git-scm.com/download/win"
            Read-Host "  Press Enter here when Git is installed" | Out-Null
            $git = Find-Git
        }
        if (-not $git) { Stop-Here "Git is still not there." "Install it from git-scm.com (all default answers), then paste the line again."; return }
    }
    Write-Host "  Done."

    # ---- the app from the private repository (without the shared laps)
    Write-Host ""; Write-Host "2 of 3: Getting the team version from GitHub" -ForegroundColor Cyan
    $work = Join-Path $env:TEMP ("pit-notes-team-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    $env:GIT_TERMINAL_PROMPT = "0"      # sign-in happens in a window, never as a question here
    while ($true) {
        Write-Host ("  If a GitHub sign-in window opens, sign in" + $(if ($user) { " as $user." } else { " with the account that was invited." }))
        $url = "https://" + $(if ($user) { "$user@" } else { "" }) + "github.com/$repo.git"
        & $git -c core.autocrlf=false -c core.longpaths=true -c advice.detachedHead=false clone -q --depth 1 --filter=blob:none --sparse $url $work
        if ($LASTEXITCODE -eq 0) { & $git -C $work -c core.autocrlf=false -c core.longpaths=true sparse-checkout set app }
        if ($LASTEXITCODE -eq 0) { break }
        Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "  GitHub did not hand out the files. Usual causes: no internet, the invitation is not accepted yet (GitHub sends it by email), or another account." -ForegroundColor Yellow
        $u = (Read-Host "  Type the GitHub user name that was invited and press Enter to try again, or just press Enter to stop").Trim()
        if (-not $u) { Stop-Here "no access to the team repository." "Accept the invitation from GitHub, then paste the line again."; return }
        if ($u -match '^[A-Za-z0-9-]{1,39}$') { $user = $u; $env:PITNOTES_USER = $u } else { Write-Host "  That is not a GitHub user name." -ForegroundColor Yellow }
    }
    if (-not (Test-Path "$work\install.ps1") -or -not (Test-Path "$work\app\ibt_coach.py")) { Stop-Here "the team repository has no complete app." "Tell your teammate to publish the app again."; return }
    Write-Host "  Done."
    if ($env:PITNOTES_LOOK_ONLY) { Write-Host "Nothing was installed (PITNOTES_LOOK_ONLY is set). The files are in: $work"; return }

    # ---- replace what is there
    Write-Host ""; Write-Host "3 of 3: Installing" -ForegroundColor Cyan
    & $ps -NoProfile -ExecutionPolicy Bypass -File "$work\install.ps1" -Web
    if ($LASTEXITCODE -eq 0) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }   # only our own temporary folder
}
