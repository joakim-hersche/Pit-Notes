"""Track edges + computed ideal line for the session map.

iRacing telemetry contains no track boundaries, so edges come from the TUM racetrack
database (centerline + left/right width, metres, LGPL-3.0, bundled in ./tracks). The
database uses its own local x/y frame, so it is fitted onto your GPS laps with a
similarity transform (rotation, mirror, translation, scale within +-3 %): a coarse grid
search and ICP initialise it, then a refinement penalises only driven points that fall
outside the track ribbon (a driven line cuts corners, so plain ICP onto the centerline
would be pulled toward the corner insides).

The ideal line is the geometric minimum-curvature line inside the edges (car centre kept
CAR_MARGIN_M from each edge): lateral offsets along the path normals minimise the squared
curvature, solved as a box-constrained QP, re-linearised on a uniformly resampled path
until it stops moving. It is not a minimum-time line: it ignores braking/traction limits,
kerbs and the late-apex benefit, so treat it as a reference, not gospel.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import scipy.optimize  # noqa: F401  (module-level on purpose: `import trackline` must raise ImportError without scipy)
import scipy.sparse  # noqa: F401
import scipy.sparse.linalg  # noqa: F401
import scipy.spatial  # noqa: F401

TRACK_DIR = Path(__file__).resolve().parent / "tracks"

# iRacing TrackName / TrackDisplayName keyword -> TUM file. Lengths are checked afterwards,
# so a wrong layout (e.g. a short configuration) is rejected rather than mis-drawn.
TRACK_KEYWORDS = [
    ("spielberg", "Spielberg"), ("red bull ring", "Spielberg"),
    ("monza", "Monza"), ("spa", "Spa"), ("silverstone", "Silverstone"),
    ("nurburgring", "Nuerburgring"), ("nürburgring", "Nuerburgring"),
    ("hockenheim", "Hockenheim"), ("zandvoort", "Zandvoort"),
    ("barcelona", "Catalunya"), ("catalunya", "Catalunya"),
    ("interlagos", "SaoPaulo"), ("suzuka", "Suzuka"),
    ("circuit of the americas", "Austin"), ("cota", "Austin"),
    ("montreal", "Montreal"), ("gilles villeneuve", "Montreal"),
    ("hungaroring", "Budapest"), ("brands hatch", "BrandsHatch"),
    ("oschersleben", "Oschersleben"), ("mexico", "MexicoCity"),
    ("shanghai", "Shanghai"), ("albert park", "Melbourne"), ("melbourne", "Melbourne"),
    ("sepang", "Sepang"), ("yas marina", "YasMarina"), ("bahrain", "Sakhir"),
    ("sochi", "Sochi"), ("norisring", "Norisring"), ("moscow", "MoscowRaceway"),
    ("indianapolis", "IMS"),
]
CAR_MARGIN_M = 0.9      # car centre must stay this far inside each edge (half a GT3's ~2.0 m width: the car just touches the edge)
FIT_EDGE_INSET_M = 0.7  # alignment: driven points are 'outside' beyond (edge - this): a car centre can reach edge-0.9 m
FIT_CENTER_WEIGHT = 0.002  # weak regulariser pulling the driven line toward the centerline
FIT_SKIP_COST = 0.01    # skip the refinement when the ICP result already leaves (almost) nothing outside
MAX_OUTSIDE_PCT = 5.0   # reject the alignment if more than this % of driven points are > OUTSIDE_TOL_M outside the edges
MAX_OUTSIDE_M = 4.0     # ... or if any driven point is further than this outside
OUTSIDE_TOL_M = 0.5
SCALE_BOUND = 0.03      # similarity scale may move at most +-3 % from 1
MAX_LEN_DIFF = 0.035    # reject if lengths differ by more than 3.5 % (different layout)


# ----------------------------------------------------------------------------- geometry
def _resample_closed(x, y, step):
    seg = np.hypot(np.diff(np.append(x, x[0])), np.diff(np.append(y, y[0])))
    s = np.concatenate([[0], np.cumsum(seg)])
    grid = np.arange(0, s[-1], step)
    xs = np.interp(grid, s, np.append(x, x[0]))
    ys = np.interp(grid, s, np.append(y, y[0]))
    return xs, ys, s[-1]


def _normals(x, y):
    tx = np.roll(x, -1) - np.roll(x, 1)
    ty = np.roll(y, -1) - np.roll(y, 1)
    h = np.hypot(tx, ty) + 1e-12
    return -ty / h, tx / h  # left-hand normal


# ----------------------------------------------------------------------------- alignment
def _umeyama(src, dst, allow_scale=True):
    mu_s, mu_d = src.mean(0), dst.mean(0)
    s0, d0 = src - mu_s, dst - mu_d
    cov = d0.T @ s0 / len(src)
    U, S, Vt = np.linalg.svd(cov)
    D = np.eye(2)
    if np.linalg.det(U @ Vt) < 0:
        D[1, 1] = -1
    R = U @ D @ Vt
    scale = (S * np.diag(D)).sum() / s0.var(0).sum() if allow_scale else 1.0
    scale = float(np.clip(scale, 0.97, 1.03))
    t = mu_d - scale * R @ mu_s
    return scale, R, t


def _ribbon_model(cx, cy, wr, wl, step=1.0):
    """Centerline/width model (database frame) at ~1 m spacing for fast point-in-ribbon tests."""
    seg = np.hypot(np.diff(np.append(cx, cx[0])), np.diff(np.append(cy, cy[0])))
    s = np.concatenate([[0], np.cumsum(seg)])
    grid = np.arange(0, s[-1], step)
    fx = np.interp(grid, s, np.append(cx, cx[0]))
    fy = np.interp(grid, s, np.append(cy, cy[0]))
    fr = np.interp(grid, s, np.append(wr, wr[0]))
    fl = np.interp(grid, s, np.append(wl, wl[0]))
    nx, ny = _normals(fx, fy)
    return fx, fy, nx, ny, fr, fl


def _outside_dist(p, model, tree):
    """Signed distance (m) of points p beyond the nearest ribbon edge (negative = inside) and the signed
    lateral offset from the centerline (+ left). p is in the database frame."""
    fx, fy, nx, ny, fr, fl = model
    _, i = tree.query(p)
    d = (p[:, 0] - fx[i]) * nx[i] + (p[:, 1] - fy[i]) * ny[i]
    out = np.where(d >= 0, d - fl[i], -d - fr[i])
    return out, d


def _refine_outside(flip, M0, t0, target_xy, model, max_pts=6000):
    """Refine the similarity transform (cur = src_flip @ M.T + t) so that the driven points sit
    inside the track ribbon. The objective only penalises driven points outside the edges
    (squared hinge, slightly inside the true edge so a car that touches the line is neutral)
    plus a weak pull of the mean squared lateral offset toward the centerline. This avoids the
    inside-of-corners bias of a plain nearest-point ICP, because a driven line always cuts
    corners and is never centred."""
    from scipy.optimize import minimize
    from scipy.spatial import cKDTree

    fx, fy = model[0], model[1]
    tree = cKDTree(np.column_stack([fx, fy]))
    tgt = target_xy
    if len(tgt) > max_pts:
        tgt = tgt[np.linspace(0, len(tgt) - 1, max_pts).astype(int)]
    s0 = math.sqrt(abs(np.linalg.det(M0)))
    th0 = math.atan2(M0[1, 0], M0[0, 0])
    Rm = lambda a: np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])  # noqa: E731

    def unpack(v):
        # v = (dtheta*rho, dtx, dty, dlogs*rho) with rho = 500 m so all params are metre-like
        th = th0 + v[0] / 500.0
        sc = s0 * math.exp(v[3] / 500.0)
        M = sc * Rm(th)
        return M, t0 + v[1:3]

    def parts(v):
        M, t = unpack(v)
        # driven points -> database frame: src = (cur - t) @ inv(M).T
        p = ((tgt - t) @ np.linalg.inv(M).T) * flip   # back to the database frame
        sc = math.sqrt(abs(np.linalg.det(M)))
        out, d = _outside_dist(p, model, tree)
        out = np.maximum(sc * out + FIT_EDGE_INSET_M, 0.0)
        return float(np.mean(out ** 2)), float(np.mean((sc * d) ** 2))

    hinge_only = lambda v: parts(v)[0]  # noqa: E731

    def cost(v):
        h, c = parts(v)
        return h + FIT_CENTER_WEIGHT * c

    bound = 500.0 * math.log(1.0 + SCALE_BOUND)
    v = np.zeros(4)
    best = cost(v)
    if hinge_only(v) < FIT_SKIP_COST:      # driven line already inside the ribbon: nothing to fix
        return unpack(v)
    for _ in range(3):
        res = minimize(cost, v, method="Powell", bounds=[(-1500, 1500), (-80, 80), (-80, 80), (-bound, bound)],
                       options={"xtol": 1e-3, "ftol": 1e-9, "maxiter": 4000})
        if res.fun < best - 1e-9:
            v, best = res.x, res.fun
        else:
            break
    return unpack(v)


def fit_to_gps(cx, cy, target_xy, wr=None, wl=None):
    """Similarity transform mapping the database centerline onto the driven GPS line.
    Returns (transform(x, y) -> (x', y'), mirrored, rms_m) where rms_m is the RMS distance of
    the driven points to the aligned centerline.

    Stages: coarse rotation/mirror grid search, ICP initialisation, then (when the track widths
    wr/wl are given) a refinement that only penalises driven points outside the ribbon."""
    from scipy.spatial import cKDTree

    tree = cKDTree(target_xy)
    src0 = np.column_stack([cx, cy])
    best = None
    sub = target_xy
    for mirror in (False, True):
        src = src0 * np.array([1, -1]) if mirror else src0
        mu_s, mu_t = src.mean(0), target_xy.mean(0)
        for ang in np.radians(np.arange(0, 360, 3)):
            R = np.array([[math.cos(ang), -math.sin(ang)], [math.sin(ang), math.cos(ang)]])
            p = (src - mu_s) @ R.T + mu_t
            d = tree.query(p[::4])[0].mean()
            if best is None or d < best[0]:
                best = (d, mirror, R, mu_s, mu_t)
    _, mirror, R, mu_s, mu_t = best
    flip = np.array([1, -1]) if mirror else np.array([1, 1])
    M, t = R.copy(), mu_t - mu_s @ R.T          # cur = (src*flip) @ M.T + t
    cur = (src0 * flip) @ M.T + t
    # ICP initialisation, matching in both directions so the fit isn't biased to one side
    if len(sub) > 8000:
        sub = sub[np.linspace(0, len(sub) - 1, 8000).astype(int)]
    for _ in range(40):
        _, i1 = tree.query(cur)
        _, i2 = cKDTree(cur).query(sub)
        sc, R2, t2 = _umeyama(np.vstack([cur, cur[i2]]), np.vstack([target_xy[i1], sub]))
        M, t = sc * R2 @ M, sc * t @ R2.T + t2
        cur = (src0 * flip) @ M.T + t
    if wr is not None and wl is not None:
        M, t = _refine_outside(flip, M, t, target_xy, _ribbon_model(cx, cy, wr, wl))
        cur = (src0 * flip) @ M.T + t
    fxs, fys, _ = _resample_closed(cur[:, 0], cur[:, 1], 1.0)
    rms = float(np.sqrt(np.mean(cKDTree(np.column_stack([fxs, fys])).query(target_xy)[0] ** 2)))

    def transform(x, y):
        p = (np.column_stack([x, y]) * flip) @ M.T + t
        return p[:, 0], p[:, 1]

    return transform, bool(mirror), rms


# ----------------------------------------------------------------------------- ideal line
def _box_qp(A, b, lo, hi, x0, iters=200):
    """min 0.5*|A x - b|^2 subject to lo <= x <= hi (A sparse, banded) by projected Newton:
    free variables get a sparse Newton step, variables stuck on a bound are held."""
    import scipy.sparse as sp
    from scipy.sparse.linalg import splu

    H = (A.T @ A).tocsr()
    c = A.T @ b
    ridge = 1e-9 * H.diagonal().mean()
    f = lambda x: 0.5 * float(np.sum((A @ x - b) ** 2))  # noqa: E731
    x = np.clip(x0, lo, hi)
    fx = f(x)
    for _ in range(iters):
        g = H @ x - c
        act = ((x <= lo + 1e-9) & (g > 0)) | ((x >= hi - 1e-9) & (g < 0))
        free = np.flatnonzero(~act)
        if len(free) == 0:
            break
        Hff = H[free][:, free] + ridge * sp.eye(len(free))
        d = np.zeros_like(x)
        d[free] = splu(Hff.tocsc()).solve(-g[free])
        step, ok = 1.0, False
        for _ in range(30):
            xn = np.clip(x + step * d, lo, hi)
            fn = f(xn)
            if fn <= fx - 1e-4 * float(g @ (x - xn)):
                ok = True
                break
            step *= 0.5
        if not ok:
            break
        small = float(np.max(np.abs(xn - x))) < 1e-7
        x, fx = xn, fn
        if small:
            break
    return x


def _signed_lateral(p, model, tree):
    """Nearest centerline index and signed lateral offset of points p (database frame)."""
    fx, fy, nx, ny = model[:4]
    _, i = tree.query(p)
    return i, (p[:, 0] - fx[i]) * nx[i] + (p[:, 1] - fy[i]) * ny[i]


def min_curvature_line(cx, cy, w_right, w_left, margin=CAR_MARGIN_M, max_iter=40, tol_m=0.01):
    """Minimum-curvature line inside the edges (car centre kept `margin` m from each edge).

    Lateral offsets d_i along the path normals minimise sum_i (n_i . (p[i-1] - 2 p[i] + p[i+1]))^2,
    i.e. the squared normal component of the second difference. With uniform arc-length
    spacing h that is h^4 * curvature^2, so it is a true curvature objective (the tangential
    part of the second difference is deliberately left out: it only measures spacing changes).
    The problem is linearised around the current path, solved as a box-constrained QP, and the
    path is resampled to uniform arc length and re-linearised until the largest move is below
    `tol_m`. Returns (x, y) with len(cx) points, starting at the centerline's first point."""
    from scipy.spatial import cKDTree
    import scipy.sparse as sp

    n = len(cx)
    model = _ribbon_model(cx, cy, w_right, w_left, step=1.0)
    tree = cKDTree(np.column_stack(model[:2]))
    lo_c = -(model[4] - margin)
    hi_c = model[5] - margin
    bad = lo_c > hi_c
    lo_c[bad] = hi_c[bad] = 0.5 * (lo_c[bad] + hi_c[bad])
    D = sp.diags([np.ones(n - 1), -2 * np.ones(n), np.ones(n - 1)], [-1, 0, 1], format="lil")
    D[0, n - 1] = 1
    D[n - 1, 0] = 1
    D = D.tocsr()
    px, py, _ = _resample_closed(cx, cy, 1.0)
    px, py = _resample_n(px, py, n)
    damp = 1.0
    prev = None
    for it in range(max_iter):
        nx, ny = _normals(px, py)
        i, d = _signed_lateral(np.column_stack([px, py]), model, tree)
        Nx, Ny = sp.diags(nx), sp.diags(ny)
        A = (Nx @ D @ Nx + Ny @ D @ Ny).tocsr()
        b = -(nx * (D @ px) + ny * (D @ py))
        step = _box_qp(A, b, lo_c[i] - d, hi_c[i] - d, np.zeros(n))
        mv = float(np.max(np.abs(step)))
        if prev is not None and mv > 0.9 * prev and it > 6:
            damp = max(0.25, damp * 0.7)   # oscillating: shorten the steps
        prev = mv
        px, py = px + damp * step * nx, py + damp * step * ny
        px, py = _resample_n(px, py, n)
        if mv < tol_m:
            break
    # report on the centerline's indexing: start at the point nearest the centerline's first point
    k = int(np.argmin(np.hypot(px - cx[0], py - cy[0])))
    return np.roll(px, -k), np.roll(py, -k)


def _resample_n(x, y, n):
    """Closed polyline resampled to n points equally spaced in arc length."""
    xs, ys = np.append(x, x[0]), np.append(y, y[0])
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(xs), np.diff(ys)))])
    g = np.linspace(0, s[-1], n, endpoint=False)
    return np.interp(g, s, xs), np.interp(g, s, ys)


def peak_curvature(x, y, win_m=8.0):
    """Peak curvature (1/m) of a closed polyline: Menger curvature of points `win_m` apart."""
    xs, ys, L = _resample_closed(x, y, 1.0)
    k = max(1, int(round(win_m / 2.0)))
    ax, ay = np.roll(xs, k) - xs, np.roll(ys, k) - ys
    bx, by = np.roll(xs, -k) - xs, np.roll(ys, -k) - ys
    cr = ax * by - ay * bx
    den = np.hypot(ax, ay) * np.hypot(bx, by) * np.hypot(ax - bx, ay - by) + 1e-12
    return float(np.max(np.abs(2 * cr / den)))


def signed_offset(px, py, lx, ly):
    """Signed lateral distance of points (px,py) from polyline (lx,ly); + = left of the line."""
    from scipy.spatial import cKDTree

    tree = cKDTree(np.column_stack([lx, ly]))
    _, i = tree.query(np.column_stack([px, py]))
    n = len(lx)
    tx = lx[(i + 1) % n] - lx[i - 1]
    ty = ly[(i + 1) % n] - ly[i - 1]
    h = np.hypot(tx, ty) + 1e-12
    tx, ty = tx / h, ty / h
    dx, dy = px - lx[i], py - ly[i]
    return tx * dy - ty * dx  # cross product (perpendicular component, signed)


def load_db_track(path: Path, step: float = 4.0):
    """Centerline resampled every `step` m, widths, and total length, in the database frame."""
    raw = np.loadtxt(path, delimiter=",", comments="#")
    x, y, wr, wl = raw[:, 0], raw[:, 1], raw[:, 2], raw[:, 3]
    seg = np.hypot(np.diff(np.append(x, x[0])), np.diff(np.append(y, y[0])))
    s = np.concatenate([[0], np.cumsum(seg)])
    cx, cy, L = _resample_closed(x, y, step)
    grid = np.arange(0, L, step)
    wr = np.interp(grid, s, np.append(wr, wr[0]))
    wl = np.interp(grid, s, np.append(wl, wl[0]))
    return cx, cy, wr, wl, float(seg.sum())


def ideal_line_db(path: Path, cx, cy, wr, wl, margin=CAR_MARGIN_M):
    """Ideal line in the database frame, cached in tracks/cache (computing one takes a few seconds)."""
    cache = path.parent / "cache" / f"{path.stem}_m{margin:.1f}.npz"
    if cache.exists():
        z = np.load(cache)
        if len(z["x"]) == len(cx):
            return z["x"], z["y"]
    ix, iy = min_curvature_line(cx, cy, wr, wl, margin=margin)
    try:
        cache.parent.mkdir(exist_ok=True)
        np.savez_compressed(cache, x=ix, y=iy)
    except OSError:
        pass
    return ix, iy


# ----------------------------------------------------------------------------- entry point
def _source_name(path: Path) -> str:
    if path.parent.name == "osm":
        return "OpenStreetMap contributors (ODbL)"
    if path.parent == TRACK_DIR and not any(path.stem == f for _, f in TRACK_KEYWORDS):
        return f"your track file: {path.name}"
    return f"TUM racetrack-database: {path.stem}"


def find_track_files(track_name: str, display_name: str) -> list[Path]:
    """Every edge source that might fit, in order of preference: your own file, the bundled
    database (keyword match), edges built earlier from OpenStreetMap. build_track() uses the
    first one whose length matches the layout, so e.g. the Nordschleife doesn't get stuck on
    the bundled Nürburgring GP file."""
    key = f"{track_name} {display_name}".lower()
    out: list[Path] = []
    own = TRACK_DIR / f"{track_name}.csv"
    if own.exists():
        out.append(own)
    for kw, fname in TRACK_KEYWORDS:
        if kw in key and (TRACK_DIR / f"{fname}.csv").exists():
            if TRACK_DIR / f"{fname}.csv" not in out:
                out.append(TRACK_DIR / f"{fname}.csv")
            break
    try:
        import osmtracks

        osm = osmtracks.osm_csv_path(track_name)
        if osm.exists():
            out.append(osm)
    except ImportError:
        pass
    return out


def find_track_file(track_name: str, display_name: str) -> Path | None:
    files = find_track_files(track_name, display_name)
    return files[0] if files else None


def build_track(track_name: str, display_name: str, track_len_m: float, lap_x, lap_y, lap_pct) -> dict:
    """Return edges + ideal line in the session's GPS frame, or {'status': reason}.

    lap_x/lap_y may hold several laps' points concatenated (NaNs are dropped); all are used.
    Result keys: status ('ok' or a reason), source, ideal/left/right ({x, y} lists), and
      fit_rms_m     RMS distance (m) of the driven points to the aligned database centerline
                    (a driven line is never centred, so a few metres is normal);
      outside_pct   percent of driven points more than OUTSIDE_TOL_M (0.5 m) outside the edges;
      outside_max_m largest distance (m) any driven point lies outside the edges.
    The alignment is rejected (status explains why) if outside_pct > MAX_OUTSIDE_PCT or
    outside_max_m > MAX_OUTSIDE_M: a correct fit puts the car inside the track."""
    files = find_track_files(track_name or "", display_name or "")
    if not files:
        return {"status": "No track-edge data for this track yet (see tracks/README.md to add one)."}
    path, mismatch = None, []
    for cand in files:
        cx, cy, wr, wl, db_len = load_db_track(cand)
        if abs(db_len - track_len_m) / track_len_m <= MAX_LEN_DIFF:
            path = cand
            break
        mismatch.append(f"{cand.stem} {db_len / 1000:.2f} km")
    if path is None:
        return {"status": f"Track-edge data ({', '.join(mismatch)}) doesn't match this layout ({track_len_m / 1000:.2f} km)."}

    ix, iy = ideal_line_db(path, cx, cy, wr, wl)

    target = np.column_stack([lap_x, lap_y])
    target = target[np.isfinite(target).all(1)]
    if len(target) < 50:
        return {"status": "Not enough GPS points to place the track edges."}
    transform, mirrored, rms = fit_to_gps(cx, cy, target, wr, wl)
    fx, fy = transform(cx, cy)
    ix, iy = transform(ix, iy)
    if mirrored:  # mirroring flips left/right
        wr, wl = wl, wr

    # make the database run in the driving direction (compare with the lap's own direction)
    from scipy.spatial import cKDTree

    tree = cKDTree(np.column_stack([fx, fy]))
    i0 = tree.query(target[[0, min(25, len(target) - 1)]])[1]
    if (i0[1] - i0[0]) % len(fx) > len(fx) / 2:
        fx, fy, wr, wl = fx[::-1], fy[::-1], wl[::-1], wr[::-1]
        ix, iy = ix[::-1], iy[::-1]
    # start the arrays at the S/F line (first lap point)
    k = cKDTree(np.column_stack([fx, fy])).query(target[0])[1]
    fx, fy, wr, wl = (np.roll(a, -k) for a in (fx, fy, wr, wl))
    k = cKDTree(np.column_stack([ix, iy])).query(target[0])[1]
    ix, iy = np.roll(ix, -k), np.roll(iy, -k)

    # how far outside the edges do the driven points lie after alignment?
    model = _ribbon_model(fx, fy, wr, wl)
    out, _ = _outside_dist(target, model, cKDTree(np.column_stack(model[:2])))
    outside_pct = float(100.0 * np.mean(out > OUTSIDE_TOL_M))
    outside_max = float(max(0.0, out.max()))
    metrics = {"fit_rms_m": round(rms, 2), "outside_pct": round(outside_pct, 1), "outside_max_m": round(outside_max, 1)}
    if outside_pct > MAX_OUTSIDE_PCT or outside_max > MAX_OUTSIDE_M:
        return {"status": (f"Track-edge data ({path.stem}) didn't line up with your GPS laps: {outside_pct:.1f}% of points "
                           f"fall outside the edges (worst {outside_max:.1f} m)."), **metrics}

    nx, ny = _normals(fx, fy)
    ix, iy = np.append(ix, ix[0]), np.append(iy, iy[0])
    r = lambda a: np.round(np.append(a, a[0]), 2).tolist()  # noqa: E731
    return {
        "status": "ok",
        "source": _source_name(path),
        **metrics,
        "ideal": {"x": np.round(ix, 2).tolist(), "y": np.round(iy, 2).tolist()},
        "left": {"x": r(fx + wl * nx), "y": r(fy + wl * ny)},
        "right": {"x": r(fx - wr * nx), "y": r(fy - wr * ny)},
        "_ideal_xy": (ix, iy),
    }
