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
- **Keeps track across sessions.** One page per car and track: pace trend, progress over the day, qualifying against the field, where your offs happen, and a practice plan built from your own best pieces of every corner.

![Car + track page](docs/cartrack.png)

![Corners sheet](docs/corners.png)

## Install

You need Windows 10 or 11 and iRacing. About five minutes, internet needed, no admin rights.

1. Download `Pit-Notes-Setup.zip` from the [latest release](../../releases/latest).
2. Right-click the zip, choose "Extract All...", then double-click `Setup.exe`.
   Windows may say "Windows protected your PC" because the file is not signed: click "More info", then "Run anyway".
3. Close iRacing while Setup runs. It turns on telemetry recording in iRacing's `app.ini`.

Setup installs its own private Python. Nothing else on your PC changes. To remove it, run `Uninstall.cmd` in `%LOCALAPPDATA%\iRacingCoach`.

## Your first session

1. Start **Pit Notes** from the desktop icon. It runs in the background and opens the dashboard. The first time, it asks for your iRacing name.
2. Drive five or more clean laps in a practice session, then get out of the car.
3. About a minute later the session appears. Open it and read the next step at the top.
4. On the Corners sheet, click "Set as goal" for that corner, then drive again.

To stop it: Coach menu (top right), "Quit coach". If something goes wrong: Coach menu, "Show log" or "Copy log", and open an issue here with the log.

## Not in this version

These exist in the author's own build but are left out until they have been tested more:

- in-car overlays (goal coach, fuel and stints)
- the race planner
- other drivers' laps as a reference
- recording of race results (finishing position, wins)

## Good to know

- **Privacy.** Everything stays on your PC. The only network use is loading the chart library (Plotly) from its CDN and, once per unknown track, a track outline from OpenStreetMap.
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
