"""Open the workbook in its own app window (no tabs, no address bar): Chrome first, then Edge, else the normal browser.

    python appwin.py [url]          # default http://localhost:8765/index.html

Kept free of heavy imports so the launcher can call it quickly when the coach is already running.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

DEFAULT_URL = "http://localhost:8765/index.html"


def _app_path(exe: str) -> str | None:
    """Path of a browser registered under Windows' App Paths (how Windows itself finds chrome.exe / msedge.exe)."""
    try:
        import winreg
    except ImportError:
        return None
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}") as k:
                p = winreg.QueryValue(k, None)
                if p and Path(p.strip('"')).is_file():
                    return p.strip('"')
        except OSError:
            continue
    return None


def find_browser() -> str | None:
    """Chrome first, then Edge (always present on Windows 10/11)."""
    env = os.environ
    candidates = {
        "chrome.exe": [Path(env.get(v, "")) / "Google/Chrome/Application/chrome.exe"
                       for v in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA") if env.get(v)],
        "msedge.exe": [Path(env.get(v, "")) / "Microsoft/Edge/Application/msedge.exe"
                       for v in ("PROGRAMFILES(X86)", "PROGRAMFILES") if env.get(v)],
    }
    for exe, paths in candidates.items():
        p = _app_path(exe) or next((str(c) for c in paths if c.is_file()), None) or shutil.which(exe)
        if p:
            return p
    return None


WIDTH_FRAC = 0.4      # window width: 2/5 of the screen ...
MIN_WIDTH = 1100      # ... but at least this many px (a 1920 px screen would give 768 px: too narrow for the workbook)
MARGIN = 10           # px gap to the screen edges (right, top, bottom)


def window_width(area_w: int) -> int:
    """Width of the app window for a work area of area_w px: WIDTH_FRAC of it, at least MIN_WIDTH, never wider than the area."""
    return min(max(int(area_w * WIDTH_FRAC), MIN_WIDTH), area_w - 2 * MARGIN)


def work_area() -> tuple[int, int, int, int] | None:
    """Primary screen minus the taskbar (left, top, right, bottom), in the same scaled pixels the browser flags use."""
    try:
        import ctypes
        from ctypes import wintypes
        r = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0):   # SPI_GETWORKAREA
            return r.left, r.top, r.right, r.bottom
    except Exception:
        pass
    return None


def window_flags() -> list[str]:
    """Docked right, almost full height, window_width() wide."""
    wa = work_area()
    if not wa:
        return []
    left, top, right, bottom = wa
    w = window_width(right - left)
    h = bottom - top - 2 * MARGIN
    x = right - w - MARGIN
    return [f"--window-position={x},{top + MARGIN}", f"--window-size={w},{h}"]


def _browser_windows(exe_name: str) -> set:
    """Visible top-level windows of the browser (Chromium window class, process image = exe_name)."""
    import ctypes
    from ctypes import wintypes
    u32, k32 = ctypes.windll.user32, ctypes.windll.kernel32
    found = set()

    def cb(hwnd, _):
        if not u32.IsWindowVisible(hwnd):
            return True
        cls = ctypes.create_unicode_buffer(64)
        u32.GetClassNameW(hwnd, cls, 64)
        if cls.value != "Chrome_WidgetWin_1":
            return True
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        h = k32.OpenProcess(0x1000, False, pid.value)   # PROCESS_QUERY_LIMITED_INFORMATION
        if h:
            buf, n = ctypes.create_unicode_buffer(520), wintypes.DWORD(520)
            if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) and buf.value.lower().endswith(exe_name.lower()):
                found.add(hwnd)
            k32.CloseHandle(h)
        return True
    u32.EnumWindows(ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(cb), 0)
    return found


def dock(hwnds) -> None:
    """Move browser windows to the app spot: docked right, almost full height, window_width() wide (physical pixels)."""
    import contextlib
    import ctypes
    u32 = ctypes.windll.user32
    with contextlib.suppress(Exception):   # physical pixels for both the work area and SetWindowPos (no-op if already set, e.g. by Qt)
        u32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    wa = work_area()
    if not wa:
        return
    left, top, right, bottom = wa
    w = window_width(right - left)
    x, y, h = right - w - MARGIN, top + MARGIN, bottom - top - 2 * MARGIN
    for hwnd in hwnds:
        u32.ShowWindow(hwnd, 9)   # SW_RESTORE: un-maximise, or the move is ignored
        u32.SetWindowPos(hwnd, 0, x, y, w, h, 0x0004 | 0x0010)   # SWP_NOZORDER | SWP_NOACTIVATE


def _place_new_window(exe_name: str, before: set, timeout_s: float = 10.0) -> None:
    """Why: Edge / Chrome ignore --window-position / --window-size when the browser is already running and reopen app
    windows where they were last.  So wait for the new window and dock it ourselves."""
    import time
    end = time.time() + timeout_s
    while time.time() < end:
        new = _browser_windows(exe_name) - before
        if new:
            time.sleep(0.4)   # let the browser finish restoring its own placement first, then override it
            dock(new)
            return
        time.sleep(0.25)


def open_app(url: str = DEFAULT_URL) -> str:
    """Open url as an app window; returns what was used ("chrome.exe", "msedge.exe" or "browser")."""
    exe = find_browser()
    if exe:
        name = Path(exe).name
        try:
            before = _browser_windows(name) if sys.platform == "win32" else set()
        except Exception:
            before = None
        try:
            subprocess.Popen([exe, f"--app={url}", *window_flags()], close_fds=True,
                             creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
        except OSError:
            exe = None
        if exe:
            if before is not None and sys.platform == "win32":   # non-daemon: a script run waits for the placement
                import threading
                threading.Thread(target=_place_new_window, args=(name, before), daemon=False).start()
            return name
    webbrowser.open(url)
    return "browser"


if __name__ == "__main__":
    print(open_app(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_URL))
