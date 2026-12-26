"""Minimal, dependency-light reader for iRacing .ibt telemetry files.

Format (little-endian):
  0..112   irsdk_header   (version, tickRate, sessionInfo offset/len, numVars, varHeaderOffset, bufLen, varBuf[])
  112..144 irsdk_diskSubHeader (sessionStartDate, startTime, endTime, lapCount, recordCount)
  varHeaderOffset: numVars * 144-byte var headers (type, offset, count, countAsTime, name, desc, unit)
  sessionInfoOffset: YAML session string (WeekendInfo, SessionInfo, DriverInfo, SplitTimeInfo, CarSetup)
  varBuf[0].bufOffset: recordCount rows of bufLen bytes, one row per tick (normally 60 Hz)

Only numpy and PyYAML are required.
"""
from __future__ import annotations

import re
import struct
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import yaml
from yaml.reader import Reader as _YamlReader

try:  # libyaml is several times faster on the 100+ kB session string
    from yaml import CSafeLoader as _BaseLoader
except ImportError:  # pragma: no cover
    from yaml import SafeLoader as _BaseLoader

_TYPES = {0: "S1", 1: "?", 2: "<i4", 3: "<u4", 4: "<f4", 5: "<f8"}


@dataclass
class Var:
    name: str
    type: int
    offset: int
    count: int
    unit: str
    desc: str


@dataclass
class IBT:
    path: Path
    tick_rate: int
    session_start_unix: int
    vars: dict[str, Var]
    session_info: dict
    data: np.ndarray = field(repr=False)  # structured array (np.memmap), one row per tick
    cache: dict = field(default_factory=dict, repr=False)  # float copies of channels, filled by ibt_report

    def has(self, name: str) -> bool:
        return name in self.vars

    def __getitem__(self, name: str) -> np.ndarray:
        return self.data[name]

    def get(self, name: str, default=None):
        return self.data[name] if name in self.vars else default

    def __len__(self) -> int:
        return len(self.data)


def _cstr(b: bytes) -> str:
    return b.split(b"\0", 1)[0].decode("latin-1").strip()


# --------------------------------------------------------------------------- session YAML
# Mirrors pyirsdk: iRacing writes UTF-8 only when the YAML starts with "Encoding: UTF8",
# otherwise the string is Windows-1252. Free-text values are not quoted by iRacing, so
# names like "[VRS] setup" or "#3" must be quoted before PyYAML sees them.
_UTF8_SIGN = b"---\nWeekendInfo:\n Encoding: UTF8"
_TRANSLATE = bytes.maketrans(b"\x81\x8d\x8f\x90\x9d", b"     ")
_QUOTED = re.compile(r'(?P<key>^\s*\w+: )"(?P<value>.*)"$', re.M)
_ALWAYS_QUOTE = re.compile(r"(?P<key>(?:DriverSetupName|UserName|TeamName|AbbrevName|Initials): )(?P<value>.+)")
_COMMA = re.compile(r"(?P<key>\w+: )(?P<value>,.*)")


class _Loader(_BaseLoader):
    pass


# 2026-11-20 style strings must stay strings (iRacing uses them as labels)
_Loader.yaml_implicit_resolvers = {
    k: [(tag, rx) for tag, rx in v if tag != "tag:yaml.org,2002:timestamp"]
    for k, v in _BaseLoader.yaml_implicit_resolvers.items()
}


def _esc(m) -> str:
    return m.group("key") + '"%s"' % re.sub(r'(["\\])', r"\\\1", m.group("value").rstrip())


def _decode_yaml(raw: bytes) -> str:
    raw = raw.split(b"\0", 1)[0]
    utf8 = raw.replace(b"\r\n", b"\n").startswith(_UTF8_SIGN)
    try:
        text = raw.translate(None if utf8 else _TRANSLATE).decode("utf-8" if utf8 else "cp1252")
    except UnicodeDecodeError:
        text = raw.translate(_TRANSLATE).decode("cp1252", errors="replace")
    text = re.sub(_YamlReader.NON_PRINTABLE, "", text).replace("\r\n", "\n")
    if utf8:
        text = _QUOTED.sub(_esc, text)
        text = _ALWAYS_QUOTE.sub(lambda m: m.group(0) if m.group("value").startswith('"') else _esc(m), text)
    else:
        text = _ALWAYS_QUOTE.sub(_esc, text)
    return _COMMA.sub(_esc, text)


def _load(text: str) -> dict:
    d = yaml.load(text, Loader=_Loader)  # noqa: S506 (SafeLoader subclass)
    return d if isinstance(d, dict) else {}


def _parse_yaml(raw: bytes | str) -> dict:
    text = _decode_yaml(raw) if isinstance(raw, bytes) else raw
    try:
        return _load(text)
    except yaml.YAMLError:
        # Last resort: keep only lines that parse on their own.
        good = []
        for line in text.splitlines():
            try:
                yaml.safe_load(line.strip() or "a: b")
                good.append(line)
            except yaml.YAMLError:
                continue
        try:
            return _load("\n".join(good))
        except yaml.YAMLError:
            return {}


# --------------------------------------------------------------------------- file
def read_ibt(path: str | Path) -> IBT:
    """Parse an .ibt. The telemetry block is np.memmap'ed (not read into RAM)."""
    path = Path(path)
    size = path.stat().st_size
    if size < 144:
        raise ValueError(f"{path.name}: file too small to be an .ibt")

    with open(path, "rb") as fh:
        head = fh.read(144)
        (ver, _status, tick_rate, _siu, si_len, si_off, n_vars, vh_off, _nbuf, buf_len) = struct.unpack_from("<10i", head, 0)
        data_off = struct.unpack_from("<i", head, 52)[0]  # varBuf[0].bufOffset
        start_date, _t0, _t1, _laps, rec_count = struct.unpack_from("<Qddii", head, 112)

        if (ver < 1 or not 0 < n_vars < 20000 or buf_len <= 0 or data_off <= 0 or data_off > size
                or vh_off < 0 or vh_off + n_vars * 144 > size or si_off < 0 or si_len < 0 or si_off + si_len > size):
            raise ValueError(f"{path.name}: not a valid .ibt header")
        fh.seek(vh_off)
        vh = fh.read(n_vars * 144)
        fh.seek(si_off)
        raw_yaml = fh.read(si_len)

    vars_: dict[str, Var] = {}
    names, formats, offsets = [], [], []
    for i in range(n_vars):
        o = i * 144
        vtype, voff, vcount = struct.unpack_from("<iii", vh, o)
        if vtype not in _TYPES:
            raise ValueError(f"{path.name}: unknown channel type {vtype}")
        name = _cstr(vh[o + 16 : o + 48])
        if name in vars_:
            continue
        vars_[name] = Var(name, vtype, voff, vcount, _cstr(vh[o + 112 : o + 144]), _cstr(vh[o + 48 : o + 112]))
        names.append(name)
        formats.append((_TYPES[vtype], (vcount,)) if vcount > 1 else _TYPES[vtype])
        offsets.append(voff)

    dtype = np.dtype({"names": names, "formats": formats, "offsets": offsets, "itemsize": buf_len})
    max_rows = (size - data_off) // buf_len
    # Disk sub-header record count is unreliable for files that were not closed cleanly.
    rows = rec_count if 0 < rec_count <= max_rows else max_rows
    if rows > 0:
        data = np.memmap(path, dtype=dtype, mode="r", offset=data_off, shape=(rows,))
    else:
        data = np.empty(0, dtype=dtype)

    session_info = _parse_yaml(raw_yaml)
    return IBT(path, tick_rate or 60, int(start_date) if start_date < 2**40 else 0, vars_, session_info, data)


def recording_driver(session_info: dict, ids: dict | None = None, my_name: str = "") -> tuple[str, bool]:
    """(name of the driver who made this recording, does the car's entry in the driver list name them?)

    Why: in team races the car's entry is the driver iRacing last had in the car, and right after a driver swap that is
    still the previous one, so whole stints were credited to the teammate.  Telemetry is only written on the PC of the
    driver in the car, and DriverUserID is that PC's account: it decides.  The name for the account comes from `ids`
    ({account id: name}, learned from recordings where both agree), else `my_name`, unless my_name is known to belong to
    another account (a friend's file)."""
    di = (session_info or {}).get("DriverInfo") or {}
    car = next((d for d in di.get("Drivers") or [] if d.get("CarIdx") == di.get("DriverCarIdx")), {})
    listed, uid = car.get("UserName") or "", di.get("DriverUserID")
    if not uid or not car.get("UserID") or uid == car["UserID"]:
        return listed, True
    ids = {str(k): v for k, v in (ids or {}).items()}
    if ids.get(str(uid)):
        return ids[str(uid)], False
    if my_name and my_name not in ids.values() and my_name != listed:
        return my_name, False
    return listed, False


if __name__ == "__main__":
    import sys

    f = read_ibt(sys.argv[1])
    wi = f.session_info.get("WeekendInfo", {})
    print(f"{f.path.name}: {len(f)} rows @ {f.tick_rate} Hz, {len(f.vars)} channels")
    print("Track:", wi.get("TrackDisplayName"), wi.get("TrackConfigName"), wi.get("TrackLength"))
    for v in f.vars.values():
        print(f"  {v.name:32s} {v.unit:12s} x{v.count:<3d} {v.desc}")
