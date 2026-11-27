Pit Notes - telemetry coach for iRacing
=======================================

Install (about 5 minutes, needs internet, no admin rights)
  1. Right-click the zip -> "Extract All..."  (don't run it from inside the zip)
  2. Double-click Setup.exe
     Windows may say "Windows protected your PC" because the file is not signed:
     click "More info" -> "Run anyway".
  3. Close iRacing while installing - Setup turns on telemetry recording in iRacing's app.ini.

Use (your first session)
  1. Start "Pit Notes" (desktop icon). There is no black window: it opens the dashboard
     in its own window and keeps running in the background.
     The first time it asks for your iRacing name - pick it from the list or type it exactly
     as shown in iRacing. You can change it later: Coach button -> iRacing name.
     To stop it: Coach button (top right) -> Quit coach.
  2. Drive 5 or more clean laps in a practice session, then get out of the car
     (back to the garage).
  3. About a minute later your session appears in the dashboard
     (the page refreshes by itself).
  4. Open it and click "Plan" (top right): it names the corners to work on.
  5. On the Corners sheet click "Set as goal".
  6. Drive again: while you drive, Pit Notes measures your goal corner on every lap.
     After you leave the car, the session page shows how often you hit it.

  Not sure what a word means? The "Guide" button in the workbook explains the terms.

Problems?
  - Coach button -> "Show log" opens the log; "Copy log" copies it, to paste into a bug report.
    (The log is the file reports\coach.log; it contains folder names with your Windows user name.)
  - Start menu -> "Pit Notes (console)" starts the same program with a window that prints everything.
  - "No telemetry files found": iRacing only records when telemetry recording is on. Close iRacing,
    start it again, drive and get back to the garage. Files go to Documents\iRacing\telemetry.

Update: run the new Setup.exe again (your goals, settings and reports are kept).
Uninstall: Uninstall.cmd in %LOCALAPPDATA%\iRacingCoach
