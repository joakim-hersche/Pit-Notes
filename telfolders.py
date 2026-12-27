"""Finds iRacing's telemetry folder.

Why not just Documents/iRacing/telemetry: Windows moves Documents (OneDrive, another drive, and in OneDrive it has the
Windows language's name, e.g. "Dokumente"), and iRacing keeps using the place it knew.  So: the folder the user entered,
the real Documents folder, every usual place in the user's folder, and, while no recording is found, the other drives.
Standard library only (the installer runs it too: python telfolders.py --iracing prints iRacing's own folder).
"""
from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
OWN_FILE = HERE / "telemetry_folder.txt"     # a folder entered by the user (Coach menu / first-run box), one per line
TAIL = Path("iRacing") / "telemetry"


def documents_dir() -> Path | None:
    """The real Documents folder (Windows 'known folder': follows OneDrive and moved Documents), None elsewhere."""
    if not sys.platform.startswith("win"):
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class GUID(ctypes.Structure):
            _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]
        guid = GUID.from_buffer_copy(uuid.UUID("FDD39AD0-238F-46AF-ADB4-6C85480369C7").bytes_le)   # FOLDERID_Documents
        ptr = ctypes.c_wchar_p()
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(ptr)) != 0:
            return None
        path = ptr.value
        ctypes.windll.ole32.CoTaskMemFree(ptr)
        return Path(path) if path else None
    except Exception:                        # optional lookup: the usual places are searched anyway
        return None


def _drives() -> list[Path]:
    """Roots of the built-in drives (no network drives, sticks or DVDs: slow, or not where iRacing writes)."""
    if not sys.platform.startswith("win"):
        return []
    import ctypes
    return [Path(f"{c}:/") for c in "CDEFGHIJKLMNOPQRSTUVWXYZ" if ctypes.windll.kernel32.GetDriveTypeW(f"{c}:\\") == 3]


def _glob(root: Path, pattern: str) -> list[Path]:
    try:
        return sorted(p for p in root.glob(pattern) if p.is_dir())
    except OSError:                          # a folder this account may not read
        return []


def own_folders() -> list[Path]:
    try:
        return [Path(x.strip()) for x in OWN_FILE.read_text(encoding="utf-8-sig").splitlines() if x.strip()]
    except OSError:
        return []


def has_recordings(p: Path) -> bool:
    try:
        return next(p.rglob("*.ibt"), None) is not None
    except OSError:
        return False


def _unique(paths: list[Path]) -> list[Path]:
    out, seen = [], set()
    for p in paths:
        k = os.path.normcase(os.path.realpath(p))
        if k not in seen:
            seen.add(k)
            out.append(p)
    return out


def find(home: Path | None = None, docs: Path | None = None, drives: list[Path] | None = None) -> list[Path]:
    """Every telemetry folder on this PC.  Never empty: without any, the place where iRacing will create it (so it is
    noticed as soon as it exists).  The arguments are for tests."""
    home = home or Path.home()
    docs = docs or documents_dir() or home / "Documents"
    found = [p for p in own_folders() if p.is_dir()]
    found += [p for p in (docs / TAIL, home / "Documents" / TAIL) if p.is_dir()]
    found += _glob(home, "*/iRacing/telemetry") + _glob(home, "OneDrive*/*/iRacing/telemetry")
    if not any(has_recordings(p) for p in found):
        for d in _drives() if drives is None else drives:
            for pat in ("iRacing/telemetry", "*/iRacing/telemetry", "*/*/iRacing/telemetry", f"Users/{home.name}/*/iRacing/telemetry"):
                found += [p for p in _glob(d, pat) if has_recordings(p)]
    return _unique(found) or [docs / TAIL]


def add_own(text: str) -> Path:
    """Remember a folder the user entered.  Accepts the telemetry folder, iRacing's folder or a path to one .ibt file."""
    p = Path(os.path.expandvars(text.strip().strip('"').strip()))
    if p.suffix.lower() == ".ibt":
        p = p.parent
    if not p.is_absolute() or not p.is_dir():
        raise ValueError("This folder does not exist on this PC. Open it in Explorer, click the address bar, copy the path and paste it here.")
    if p.name.lower() != "telemetry" and (p / "telemetry").is_dir():
        p = p / "telemetry"
    if len(p.parts) < 2:
        raise ValueError("That is a whole drive. Choose the folder with your .ibt files.")
    rows = _unique([*own_folders(), p])
    OWN_FILE.write_text("\n".join(str(x) for x in rows) + "\n", encoding="utf-8")
    return p


def iracing_dir() -> Path:
    """iRacing's own folder: the one with app.ini in it, else the one belonging to the telemetry folder."""
    c = [p.parent for p in find()] + [(documents_dir() or Path.home() / "Documents") / "iRacing"]
    return next((p for p in c if (p / "app.ini").is_file()), c[0])


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    print(iracing_dir() if "--iracing" in sys.argv else "\n".join(str(p) for p in find()))
