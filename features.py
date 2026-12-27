"""Which optional parts are in this copy of the program.

Why: the public release leaves out some parts (in-car overlays, race planner, other drivers' laps, race results).  Each
of them is a file next to this one; when the file is not there the rest still runs and its buttons, columns and texts
are not shown.  One list here, used by the coach (/api/setup, /api/ping), the page builders and the live engine.
"""
from __future__ import annotations

from pathlib import Path

HERE = Path(__file__).resolve().parent
# feature -> the file that carries it
_FILES = {"overlay": "overlay.py", "planner": "race_planner.html", "others": "others.py", "results": "results.py", "team": "teamsync.py"}


def has(name: str) -> bool:
    """True when the file of feature `name` ('overlay', 'planner', 'others', 'results', 'team') exists in this copy."""
    return (HERE / _FILES[name]).is_file()


def available() -> dict[str, bool]:
    """All features as {name: bool}, for the JSON the pages read."""
    return {k: has(k) for k in _FILES}
