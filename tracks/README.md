# Track edge data and ideal line

## Data source and licence

The `*.csv` files are from the TUM Institute of Automotive Technology
[racetrack-database](https://github.com/TUMFTM/racetrack-database), released under the
**LGPL-3.0** (see `LICENSE-TUM-racetrack-database.txt`). Files are surveyed centerlines of
real circuits, not iRacing's own laser-scanned geometry.

## CSV format

One row per centerline point, in the database's own local metric frame (it is aligned to
your GPS laps at run time, including a possible mirror):

    # x_m,y_m,w_tr_right_m,w_tr_left_m
    -1.208178,-0.934589,6.167,5.970

`w_tr_right_m` / `w_tr_left_m` are the distances from the centerline to the right / left
track edge in the driving direction. The loop is closed implicitly (no repeated last row).

## Adding a track

1. Create `tracks/<TrackName>.csv` in the format above, where `<TrackName>` is the iRacing
   `TrackName` from the session info (a file with exactly that name is matched first).
   Otherwise add a keyword entry to `TRACK_KEYWORDS` in `trackline.py`.
2. The file's length must be within 3.5 % of the session's track length, or it is rejected
   as a different layout.
3. Run `python3 precompute_lines.py` (optional: the ideal line is otherwise computed and
   cached in `tracks/cache/<name>_m<margin>.npz` on first use). Cache file names include
   `CAR_MARGIN_M`; delete the old ones if you change it.

## What the ideal line is

The geometric **minimum-curvature line** inside the edges, keeping the car centre
`CAR_MARGIN_M` (0.9 m, about half a GT3's width) from each edge. It is a shortest-and-smoothest
path, **not a minimum-time line**.

Limits:

- The survey data can differ from iRacing's laser scan by roughly 1-2 m in position and
  width. The alignment only guarantees that your driven points sit inside the edges
  (`outside_pct`, `outside_max_m` in the result); edges can still be off by that much.
- Kerbs, track limits and run-off use are ignored.
- Braking and traction limits are ignored, so a later apex that gives a faster exit is not
  modelled. Use the line as a reference for where the track allows a smooth path, not as a
  target lap.
