# Builds the shareable installer zip (no personal data):  powershell -ExecutionPolicy Bypass -File installer\build.ps1 [-Public] [-Out <zip>] [-StageOnly <folder>]
# Output: <Desktop>\Pit-Notes-Setup.zip  containing  Setup.exe, install.ps1, README.txt, app\...
# "Pit Notes.exe" is built as a Windows program (no console); the coach runs under pythonw.exe and logs to reports\coach.log.
# -Public: the public version (no overlays, race planner, other drivers' laps or race results). It is made from the file
#   list installer\public_files.txt (build_public.ps1 into a temporary folder). In a copy of the project that already is the
#   public one (no overlay.py) this is on by itself.
# -StageOnly <folder>: only put the installer files into that (new or empty) folder: no zip, no personal-data scan.
#   Used by get.ps1 (the one-line install), which builds the installer on the user's own PC from the downloaded code.
param(
    [string]$Out = (Join-Path ([Environment]::GetFolderPath("Desktop")) "Pit-Notes-Setup.zip"),
    [switch]$Public,
    [string]$StageOnly = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$stage = Join-Path $env:TEMP "Pit-Notes-Setup"
if ($StageOnly) {
    $stage = [IO.Path]::GetFullPath($StageOnly)
    if ((Test-Path $stage) -and @(Get-ChildItem $stage -Force).Count) { throw "The -StageOnly folder must be new or empty: $stage" }   # never delete a folder somebody named
} else {
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
}
$app = Join-Path $stage "app"
New-Item -ItemType Directory -Force $app | Out-Null

$isPublicTree = -not (Test-Path (Join-Path $root "overlay.py"))
if ($Public -and -not $isPublicTree) {
    $pubSrc = Join-Path $env:TEMP "Pit-Notes-public-src"       # our own temporary folder: build_public.ps1 may empty it
    & (Join-Path $PSScriptRoot "build_public.ps1") -Out $pubSrc | Out-Host
    $root = $pubSrc
}
$Public = $Public -or $isPublicTree

# App files only - never goals, goal log, reports, others/, my_name.txt, race plans.
$files = @(Get-ChildItem $root -Filter *.py | ForEach-Object Name) + @(
    "coach_ui.js", "session_template.html", "README.md", "requirements.txt", "environment.yml", "coach.ico", "THIRD_PARTY.md")
if (-not $Public) { $files += "race_planner.html"; if (Test-Path (Join-Path $root "team.json")) { $files += "team.json" } }   # team.json: address of the private team repository (Update button)
foreach ($f in $files) { Copy-Item (Join-Path $root $f) $app }
Get-ChildItem $root -Filter "LICENSE*" -File | ForEach-Object { Copy-Item $_.FullName $app }   # the project's licence, once the owner has chosen one
foreach ($d in "tracks", "tracks_names") { Copy-Item (Join-Path $root $d) $app -Recurse }
Get-ChildItem $app -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force
Copy-Item (Join-Path $PSScriptRoot "Uninstall.ps1") $app          # Setup copies it into the install folder; the Start menu entry "Uninstall Pit Notes" runs it

# Overlay defaults from my settings, minus my button box mapping.
# (coach_settings.json is not in the repository: without it the overlay's built-in defaults apply.)
$settings = Join-Path $root "coach_settings.json"
if (-not $Public -and (Test-Path $settings)) {
    $s = Get-Content $settings -Raw | ConvertFrom-Json
    $s.PSObject.Properties.Remove("joy")
    [IO.File]::WriteAllText((Join-Path $app "coach_settings.json"), ($s | ConvertTo-Json -Depth 5))
}

# Executables with the icon (.NET Framework compiler that ships with Windows).
$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$ico = Join-Path $root "coach.ico"
& $csc /nologo /target:winexe /optimize "/win32icon:$ico" "/out:$(Join-Path $app 'Pit Notes.exe')" (Join-Path $PSScriptRoot "Launcher.cs")
if ($LASTEXITCODE) { throw "Launcher compile failed" }
& $csc /nologo /target:exe /optimize "/win32icon:$ico" "/out:$(Join-Path $stage 'Setup.exe')" (Join-Path $PSScriptRoot "Setup.cs")
if ($LASTEXITCODE) { throw "Setup compile failed" }
Copy-Item (Join-Path $PSScriptRoot "install.ps1") $stage
Copy-Item (Join-Path $PSScriptRoot $(if ($Public) { "README-public.txt" } else { "README.txt" })) (Join-Path $stage "README.txt")

if ($StageOnly) { "Installer files are in $stage"; exit 0 }

# Safety net: no personal data in the package. Looks for the builder's Windows user name, a user folder path, and every
# line of installer\private_patterns.txt (your own name etc.; not in the repository, one regular expression per line).
# The project's own GitHub address is taken out first: it is public anyway and the one-line install (get.ps1) needs it.
$repoSlug = "joakim-hersche/Pit-Notes"      # also matches the start of the private team repository's address in team.json (-replace ignores case)
$patterns = @([regex]::Escape($env:USERNAME), [regex]::Escape('C:' + [char]92 + 'Users' + [char]92))
$extra = Join-Path $PSScriptRoot "private_patterns.txt"
if (Test-Path $extra) { $patterns += @(Get-Content $extra | Where-Object { $_.Trim() }) }
$bad = Get-ChildItem $stage -Recurse -File | Where-Object { ([IO.File]::ReadAllText($_.FullName) -replace [regex]::Escape($repoSlug), "") -match ($patterns -join "|") }
if ($bad) { throw "personal data found: $($bad.FullName -join ', ')" }

Remove-Item $Out -Force -ErrorAction SilentlyContinue
if ($pubSrc) { Remove-Item $pubSrc -Recurse -Force -ErrorAction SilentlyContinue }   # our own temporary public copy
Compress-Archive (Join-Path $stage "*") $Out
"{0}  ({1:N1} MB){2}" -f $Out, ((Get-Item $Out).Length / 1MB), $(if ($Public) { "  [public version]" } else { "" })
