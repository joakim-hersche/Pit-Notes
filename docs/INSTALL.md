# Installing and removing Pit Notes: details

The short version is in the [README](../README.md). This page has the details for when something does not go as described.

## Two ways to install

- **One line in PowerShell** (README, "Way 1"). It downloads the source code from GitHub into a temporary folder, builds `Pit Notes.exe` there from `installer/Launcher.cs` with the C# compiler that is part of Windows, and runs `install.ps1`. No file comes through the browser, so there is no "Windows protected your PC" box. The temporary folder is removed when the install has finished.
- **Setup.exe from the release zip** (README, "Way 2"). The same `install.ps1`, started by a double-click.

Everything below applies to both. Where it says "start Setup again", paste the line again if you used the first way.

## If Setup does not start or stops

- **The pasted line prints red text about "running scripts is disabled".** That should not happen with the line as written. Check that you pasted the whole line, including `| iex` at the end.

- **"Windows protected your PC" with only a "Don't run" button.** Click the small text **More info**, then **Run anyway**. Windows shows this for any program that has no paid code-signing certificate. To check the download first, compare its SHA-256 with the one on the release page (instructions in the README).
- **Setup says it cannot find its files.** You started `Setup.exe` from inside the zip. Right-click the zip, choose "Extract All...", and start `Setup.exe` from the new folder.
- **Setup says a download did not work.** Check your internet connection (and that a VPN or firewall is not blocking github.com or pypi.org), then start `Setup.exe` again. It continues where it stopped.
- **Setup waits for iRacing.** iRacing rewrites its settings file when it closes, so Setup waits until iRacing (the sim and the iRacing launcher) is closed, then continues by itself.
- **Antivirus removes or blocks Setup.exe.** It is a small unsigned program that starts `install.ps1`, which you can read in Notepad. Add an exception if you trust it, or do not install.

## If no session appears

1. Open `Documents\iRacing\telemetry`. After a drive, a new file ending in `.ibt` should be there. If not, telemetry recording in iRacing is off: close iRacing completely, run `Setup.exe` again, start iRacing, drive and get out of the car. (Alt+L in iRacing also starts and stops recording by hand.)
2. If the `.ibt` files are there but nothing shows up, your Documents folder may be somewhere else (for example OneDrive). The empty dashboard page lists the folders Pit Notes looks in; copy your `.ibt` files into the first one.
3. Check that you drove 5 or more clean laps. Pit Notes only uses clean laps for its advice.

## What exactly Setup changes

- Creates the folder `iRacingCoach` in your Windows user's local app data (`%LOCALAPPDATA%`). It contains the program, `.venv` and `python` (Pit Notes' own Python), `tools` (the `uv` helper), your data (goals, settings, reports) and `Uninstall.ps1`.
- Edits `Documents\iRacing\app.ini`, section `[Misc]`: sets `irsdkEnableDisk`, `irsdkAutoLogDisk`, `irsdkEnableMem` and `irsdkLogSetup` to `1` (only those that were not already `1`). The old file is copied to `app.ini.bak-coach`, and `app_ini_changes.json` in the Pit Notes folder records the old value of each line that was changed.
- Creates the desktop icon `Pit Notes` and the Start menu folder `Pit Notes`.
- Nothing else: no registry entries, no services, no startup entries, no administrator rights.

## Uninstall and getting the iRacing setting back

**Normal way:** Start menu, Pit Notes, **Uninstall Pit Notes** (close iRacing first). It puts back only the `app.ini` lines that Setup changed, and only if they still have the value Setup gave them; lines you changed yourself since are left alone and listed. It then removes the shortcuts and the Pit Notes folder, and asks whether to keep your goals, settings and reports.

**If the shortcut is gone:** open the Pit Notes folder (press Windows key + R, type `%LOCALAPPDATA%\iRacingCoach`, press Enter) and double-click `Uninstall.cmd`.

**By hand** (if the folder is already gone): close iRacing, open `Documents\iRacing\app.ini` in Notepad and set the four lines above to the values you want. Pit Notes' only effect on them is turning them on, so setting `irsdkAutoLogDisk=0` and `irsdkEnableDisk=0` stops iRacing from saving telemetry files by itself. If `app.ini.bak-coach` still exists, it is the file as it was before Setup: copying it over `app.ini` (with iRacing closed) restores everything, including any other change you made since.
