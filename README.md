# Pit Notes

A telemetry coach for iRacing that runs on your own PC. After every session it tells you one thing to work on: one corner, one change.

Free, open source, and offline: your telemetry never leaves your computer.

![Session summary](docs/summary.png)

Not affiliated with or endorsed by iRacing.com Motorsport Simulations.

## What it does

- **Reads your telemetry by itself.** Leave it running while you drive. About a minute after you get out of the car, the session appears in the dashboard.
- **Gives you the answer first.** Every session opens on a summary: your best lap against your personal best, the next step in one sentence, the two corners that cost the most and which part of each corner the time goes in.
- **Lets you set a goal.** Pick a corner, click "Set as goal" (brake point, minimum speed, throttle point). Your laps are measured against it while you drive, and the result is in the dashboard afterwards.
- **Shows the detail when you want it.** Lap-against-lap traces, a corner map with brake, apex and throttle points, braking, technique, consistency, tires and setup.
- **Compares what matters.** Take several corners that flow together as one section, or compare normal laps: what a driver usually does over a whole race or one stint, instead of one lucky lap.
- **Keeps track across sessions.** One page per car and track: pace trend, progress over the day, qualifying against the field, where your offs happen, and a practice plan built from your own best pieces of every corner.

![Car + track page](docs/cartrack.png)

![Corners sheet](docs/corners.png)

## Install

You need Windows 10 or 11 and iRacing. It takes about 5 minutes, needs an internet connection, and does not need administrator rights.

There are two ways. Both install the same thing.

### Way 1: paste one line (no Windows warning)

1. Press the Windows key, type `PowerShell`, press Enter. A window opens. (The Command Prompt works too.)
2. Paste this line and press Enter:
   ```
   powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/joakim-hersche/Pit-Notes/main/installer/get.ps1 | iex"
   ```
3. Continue at step 5 below ("Wait while Setup works").

The line downloads this page's source code, builds the small program behind the desktop icon on your own PC, and runs the same install script as Setup. Because nothing is downloaded through your browser, Windows does not show its warning box. To look before installing, type `$env:PITNOTES_LOOK_ONLY = 1` in PowerShell and press Enter first: the line then only downloads and builds, and shows you the folder. The script it runs is [installer/get.ps1](installer/get.ps1), about 60 lines.

### Way 2: download Setup

1. **Download.** On the [latest release](../../releases/latest) page, click `Pit-Notes-Setup.zip`. Your browser saves it in your Downloads folder.
2. **Unzip it.** Open your Downloads folder, right-click `Pit-Notes-Setup.zip`, choose "Extract All...", then click "Extract". A new folder opens. (Do not start Setup from inside the zip: it will not find its files.)
3. **Start Setup.** In the new folder, double-click `Setup` (it may show as `Setup.exe`).
4. **Windows shows a warning.** A blue box appears: "Windows protected your PC". At first its only button says "Don't run". Click the small text **More info**, then click the button **Run anyway**.
   Windows shows this because Setup is not signed with a paid code-signing certificate. That is normal for free hobby tools; it does not mean Windows found anything wrong. If you prefer to look first: Setup.exe only starts `install.ps1`, a plain text file in the same folder that you can open in Notepad, and all the source code is on this page.
5. **Wait while Setup works.** A black window counts through "Step 1 of 5" to "Step 5 of 5" and says what each step does and about how long it takes. If iRacing is open, it asks you to close it (see below) and continues by itself. Leave the window open until it says **Installed. You can close this window.**
   Setup asks one question at the end: press Enter to start Pit Notes now, or type `n` and press Enter to finish without starting it.
6. **If something goes wrong,** the window says what happened and what to do. Most often it is the internet connection: check it and start Setup again. Setup can be run again at any time and does not install anything twice.

### Want to check the download first? (optional)

You can skip this. It is for people who like to verify a file before running it.

The release page lists the file's SHA-256, a fingerprint of the exact file. To compute yours, press the Windows key, type `PowerShell`, press Enter, and paste this line:
```
Get-FileHash "$env:USERPROFILE\Downloads\Pit-Notes-Setup.zip" -Algorithm SHA256
```
If the long code under "Hash" matches the one on the release page, the file is the one that was published. If it does not match, do not run it, and download it again from the release page.

The release page shows the SHA-256 in its description, next to the download.

### What Setup changes on your PC

- **A folder for the app**, `Pit Notes`, inside your Windows user's local app data. It holds Pit Notes and its own copy of Python that nothing else on your PC uses. The folder is named `iRacingCoach` for historical reasons.
- **One setting in iRacing.** iRacing only saves telemetry files if a setting in its file `Documents\iRacing\app.ini` is on. Setup turns on four related lines there (and saves a copy of your old file next to it as `app.ini.bak-coach`). Nothing else in the file is touched. iRacing must be closed while this happens; Setup waits until you have closed it.
- **Shortcuts.** A `Pit Notes` icon on your desktop, and a Start menu folder `Pit Notes` with `Pit Notes`, `Pit Notes (console)` (a version with a window that shows what it is doing, for finding problems) and `Uninstall Pit Notes`.

A **telemetry file** is what iRacing records of a drive: speed, brake, throttle, steering and so on, lap after lap. Pit Notes reads these files from `Documents\iRacing\telemetry`. A **clean lap** is a full lap at your normal pace: not an in-lap or out-lap, and no big off or spin that makes it much slower than your best.

### What it sends over the internet

Nothing from your telemetry, your name or your laps ever leaves your PC. Pit Notes only downloads things:

- **During Setup:** the small helper program `uv` and Python itself, from github.com (astral-sh/uv and astral-sh/python-build-standalone), and the Python packages Pit Notes needs (numpy, scipy, pyyaml, plotly, pyirsdk) from pypi.org, Python's official package site.
- **While Pit Notes runs:** the chart library Plotly from cdn.plot.ly when a page is opened, and, once for each track it has no outline for, an outline of that track from OpenStreetMap (overpass-api.de). That request contains the track's map position, nothing about you.

### Uninstall

Press the Windows key, type `Uninstall Pit Notes` (or open Start menu, Pit Notes, Uninstall Pit Notes) and press Enter. Close iRacing first. Uninstall:

- puts the iRacing setting back the way it was before Setup (only the lines Setup changed, and only if you have not changed them again since),
- removes both shortcuts and the Pit Notes folder,
- asks whether to keep your goals, settings and reports (Enter keeps them; they stay in the Pit Notes folder so a later install continues where you left off),
- never touches your iRacing telemetry files.

Pit Notes does not appear in the Windows "Installed apps" list; use the Start menu entry. If you cannot find it, see [docs/INSTALL.md](docs/INSTALL.md) for other ways, including undoing the iRacing setting by hand.

## Your first session

1. Start **Pit Notes** from the desktop icon. It runs in the background (there is no program window; it opens the dashboard in your browser). The first time, the dashboard asks for your iRacing name. Pick it from the list or type it exactly as iRacing shows it. "Later" skips this for now: nothing is saved and it asks again the next time you open Pit Notes. You can change the name any time: Coach (top right), then iRacing name, then Change.
2. In iRacing, drive 5 or more clean laps in any session, then get out of the car (back to the garage).
3. About a minute later the session appears in the dashboard by itself. Open it and read the next step at the top. If you see "Practice plan" at the top right, it lists the corners to work on.
4. On the Corners sheet, click "Set as goal" for that corner, then drive again.

**How do I know it worked?** Start Pit Notes and open the dashboard: before your first drive it shows "No sessions yet" with what to do next. After your first drive it lists the session. **Nothing after a few minutes?** The empty dashboard page explains the two usual causes: telemetry recording is off (look for new `.ibt` files in `Documents\iRacing\telemetry`; if there are none, close iRacing, run Setup again, start iRacing and drive again) or your files are in another folder (Pit Notes shows where it looks; copy the files into the first folder).

To stop it: Coach (top right), then Quit coach. If something goes wrong: Coach, then "Show log" or "Copy log", and open an issue here with the log.

## Good to know

- **Privacy.** Everything stays on your PC. See "What it sends over the internet" above.
- **Early version.** It has been used on two PCs. Expect rough edges on setups the author doesn't have (triple screens, VR, other telemetry folders). Bug reports are welcome; there is no support promise.
- **The log contains your Windows user name** in file paths. Check it before posting.

## For developers

The dashboard is plain Python that writes static HTML pages; the coach is a small local web server on `http://localhost:8765`.

```
conda create -n pitnotes -c conda-forge --override-channels python=3.12 numpy pyyaml scipy plotly "libblas=*=*openblas"
conda run -n pitnotes python -m pip install pyirsdk
python ibt_report.py            # build the pages once
python ibt_coach.py             # run the coach with a console
```

The session page (`session_template.html`) is generated from `devtools/src/*` with `sh devtools/assemble.sh`.

## License

MIT, see [LICENSE](LICENSE). Bundled track data and libraries keep their own licenses: see [THIRD_PARTY.md](THIRD_PARTY.md).
