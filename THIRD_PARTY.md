# Third-party software and data

Pit Notes is an independent project. It is **not affiliated with, endorsed by or sponsored by iRacing.com Motorsport
Simulations**. "iRacing" is a trademark of iRacing.com Motorsport Simulations; it is used here only to say which
simulator the telemetry files come from.

This file lists what the project ships or needs, and the licence of each part. "Checked" says where the licence was
read from; "not checked here" means it is stated from general knowledge and should be verified before a release.

## Data that ships in this repository

| What | Where | Licence | Checked |
|---|---|---|---|
| TUM racetrack-database: centerline and track width of real circuits | `tracks/*.csv` (licence text: `tracks/LICENSE-TUM-racetrack-database.txt`) | LGPL-3.0 | `tracks/README.md` and the licence file (GNU LGPL v3 text); the upstream repository was not re-checked |
| Corner numbers and names per track | `tracks_names/*.json` | Facts about circuits; each file's `_note` says how it was made and from which source | see the open question below |

**TUM racetrack-database** (Technical University of Munich, Institute of Automotive Technology,
<https://github.com/TUMFTM/racetrack-database>). Used unchanged as input. The ideal line computed from it
(`tracks/cache/*.npz`, made on your PC by `trackline.py`) is a derived work; the code that makes it is in this repository
and can be replaced. The LGPL requires that the licence text travels with the data (it does: `tracks/`) and that
users may replace the data: put your own `tracks/<TrackName>.csv` in the folder (`tracks/README.md` explains the format).

**Open question for the maintainer:** the corner labels in `tracks_names/` follow the turn numbers shown on iRacing's own
track maps (the source URL is in each file's `_note`). Corner numbers are facts about a circuit, but check iRacing's terms
for the maps before publishing those files, or label from public sources only.

## Data fetched while the program runs

**OpenStreetMap** (<https://www.openstreetmap.org>). For circuits that are not in the TUM database the program can ask the
Overpass API (`overpass-api.de`) once per track for the mapped track surface, and builds track edges from it
(`osmtracks.py`; results stay on your PC in `tracks/osm/` and `tracks/osm_cache/`). Switch off with `USE_OSM = False` in
`ibt_report.py`.
Licence: Open Database Licence (ODbL) 1.0, <https://opendatacommons.org/licenses/odbl/1-0/>.
Attribution: **Contains data from OpenStreetMap, (c) OpenStreetMap contributors, available under the Open Database Licence.**
Generated edge files carry this note in their first line. If you share generated reports or the `tracks/osm/` files, keep it.

## Loaded by the workbook pages

**Plotly.js** (<https://plotly.com/javascript/>), MIT licence, (c) Plotly, Inc. The pages load version 2.35.2 from
`cdn.plot.ly` (`PLOTLY_CDN` in `ibt_report.py`); with `--offline` they use the copy that ships inside the `plotly` Python
package. Checked: the header of that file says "Licensed under the MIT license". Nothing from Plotly is stored in this
repository.

## Python packages (installed by Setup or `environment.yml`, not stored in this repository)

| Package | Used for | Licence | Checked |
|---|---|---|---|
| NumPy 2.x | all telemetry arrays | BSD-3-Clause | package metadata (the wheel's licence expression also lists the bundled BSD-3-Clause, 0BSD, MIT, Zlib, CC0-1.0 parts) and conda-forge metadata |
| SciPy 1.x | track edges and ideal line (optional) | BSD-3-Clause | package metadata and conda-forge metadata |
| PyYAML 6.x | session info inside `.ibt` files | MIT | package metadata |
| PySide6 / Qt for Python 6.x (with Qt 6) | the in-car overlay windows (only in builds that include the overlay; the public version does not use it) | LGPL-3.0-only (Qt for Python is also offered under GPL-3.0 and a commercial licence) | conda-forge metadata of `pyside6` and `qt6-main` in the development environment |
| pyirsdk 1.3.x (<https://github.com/kutu/pyirsdk>, by Mihail Latyshov) | reading iRacing live | MIT | package metadata |
| plotly (Python package), only for `--offline` | copies `plotly.min.js` | MIT | package metadata |

PySide6 and Qt are loaded dynamically from the installed packages and are not modified or copied into this repository,
which is what the LGPL asks for: you can replace them with another build of the same version line. Their source code is
available from <https://code.qt.io/>.

## Tools the installer downloads

| Tool | Used for | Licence | Checked |
|---|---|---|---|
| uv (<https://github.com/astral-sh/uv>) | creates the private Python environment | MIT or Apache-2.0 | not checked here |
| CPython 3.12 (python-build-standalone, via uv) | the Python the coach runs with | PSF licence | not checked here |

## Fonts

The pages use fonts that are already on the PC (Bahnschrift on Windows 10 / 11, otherwise Inter, Arial or the system
UI font). No font files are shipped.

## Your own data

Telemetry files, goals, reports and race plans stay on your PC and are never uploaded by this program. The only network
use is the Plotly CDN, the optional OpenStreetMap lookup above, and the Setup program's downloads.
