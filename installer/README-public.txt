Pit Notes - telemetry coach for iRacing
=======================================

Pit Notes reads iRacing's telemetry files after each session and tells you one thing to work on:
one corner, one change. It runs on your own PC. Nothing from your telemetry is uploaded.

A "telemetry file" is what iRacing records of a drive (speed, brake, throttle, steering ...).
A "clean lap" is a full lap at your normal pace: not an in-lap or out-lap, and no big off or spin.

INSTALL  (about 5 minutes, needs internet, no administrator rights)

  1. Unzip. Right-click the zip file -> "Extract All..." -> click "Extract". A new folder opens.
     Do not start Setup from inside the zip: it will not find its files.
  2. In the new folder, double-click "Setup" (may show as Setup.exe).
  3. Windows shows a blue box "Windows protected your PC". At first its only button says
     "Don't run". Click the small text "More info", then the button "Run anyway".
     Why: Setup is not signed with a paid code-signing certificate. That is normal for free hobby
     tools; it does not mean Windows found anything wrong.
     If you want to look first: Setup.exe only starts install.ps1, a plain text file in this folder
     that you can open in Notepad.
  4. A black window counts "Step 1 of 5" ... "Step 5 of 5" and says what each step does and how long
     it takes. If iRacing is open it asks you to close it and then continues by itself.
     Leave the window open until it says "Installed. You can close this window."
     At the end it asks: press Enter to start Pit Notes now, or type n and press Enter to finish.
  5. If something goes wrong, the window says what happened and what to do (most often: check your
     internet connection and start Setup again). Setup can be run again at any time.

  Optional - check the download: the release page lists the zip file's SHA-256. In PowerShell
  (Windows key, type PowerShell, Enter) run:
      Get-FileHash "$env:USERPROFILE\Downloads\Pit-Notes-Setup.zip" -Algorithm SHA256
  The code under "Hash" must match the one on the release page. If not, do not run it.

WHAT SETUP CHANGES ON YOUR PC
  - A folder for the app (named iRacingCoach, in your Windows user's local app data) with its own
    copy of Python that nothing else on your PC uses.
  - One setting in iRacing: iRacing only saves telemetry files if a setting in
    Documents\iRacing\app.ini is on. Setup turns on four related lines there and keeps a copy of
    your old file next to it as app.ini.bak-coach. Nothing else in that file is touched.
    Uninstall puts the setting back.
  - Shortcuts: a "Pit Notes" icon on the desktop, and a Start menu folder "Pit Notes" with
    Pit Notes, Pit Notes (console) and Uninstall Pit Notes.

WHAT IT SENDS OVER THE INTERNET
  Nothing from your telemetry, your name or your laps. It only downloads:
  - During Setup: the helper program uv and Python itself from github.com (astral-sh/uv and
    astral-sh/python-build-standalone), and the Python packages (numpy, scipy, pyyaml, plotly,
    pyirsdk) from pypi.org.
  - While running: the chart library Plotly from cdn.plot.ly, and once for each track without an
    outline, that track's outline from OpenStreetMap (overpass-api.de; the request contains the
    track's map position, nothing about you).

YOUR FIRST SESSION
  1. Start "Pit Notes" (desktop icon). There is no program window: it opens the dashboard in your
     browser and keeps running in the background.
     The first time it asks for your iRacing name - pick it from the list or type it exactly as
     shown in iRacing. "Later" skips this for now: nothing is saved and it asks again the next time
     you open Pit Notes. You can change the name any time: Coach button (top right) -> iRacing name
     -> Change.
  2. In iRacing, drive 5 or more clean laps in any session, then get out of the car (back to the
     garage).
  3. About a minute later your session appears in the dashboard (the page refreshes by itself).
     Before that the dashboard shows "No sessions yet" and what to do next.
  4. Open the session. If you see "Practice plan" at the top right, it names the corners to work on.
  5. On the Corners sheet click "Set as goal".
  6. Drive again: while you drive, Pit Notes measures your goal corner on every lap.
     After you leave the car, the session page shows how often you hit it.

  Not sure what a word means? The "Guide" button in the workbook explains the terms.

NOTHING AFTER A FEW MINUTES?
  - Telemetry recording is off: look in Documents\iRacing\telemetry for new files ending in .ibt.
    None? Close iRacing completely, run Setup again (it turns recording on), start iRacing and
    drive again. You can also press Alt+L in iRacing to record by hand.
  - Your files are in another folder: the empty dashboard page shows the folders Pit Notes looks in.
    Copy your .ibt files into the first one.

STOP, PROBLEMS, UPDATE, UNINSTALL
  - Stop: Coach button (top right) -> Quit coach.
  - Problems: Coach button -> "Show log" opens the log, "Copy log" copies it, to paste into a bug
    report. (The log contains folder names with your Windows user name: look it over first.)
    Start menu -> Pit Notes -> "Pit Notes (console)" starts the same program with a window that
    prints everything.
  - Update: run the new Setup.exe again (your goals, settings and reports are kept).
  - Uninstall: Start menu -> Pit Notes -> Uninstall Pit Notes. Close iRacing first. It puts the
    iRacing setting back, removes the shortcuts and the app, and asks whether to keep your goals,
    settings and reports (Enter keeps them). It never touches your telemetry files.
    (Pit Notes is not in the Windows "Installed apps" list. Same thing: Uninstall.cmd in the app folder.)
