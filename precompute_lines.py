"""Precompute the ideal line for every track in ./tracks (cached in tracks/cache).
Only needed after adding a new track file or changing CAR_MARGIN_M; reports do this
automatically on first use. Prints peak curvature (1/m) of the centerline vs the ideal line."""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trackline as tl  # noqa: E402

for p in sorted(tl.TRACK_DIR.glob("*.csv")):
    t = time.time()
    cx, cy, wr, wl, L = tl.load_db_track(p)
    ix, iy = tl.ideal_line_db(p, cx, cy, wr, wl)
    print(f"{p.stem:14s} {L/1000:5.2f} km  {time.time()-t:5.1f}s  "
          f"peak curvature centerline {tl.peak_curvature(cx, cy):.3f}  ideal {tl.peak_curvature(ix, iy):.3f}", flush=True)
