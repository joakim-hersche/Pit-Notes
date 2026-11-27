#!/usr/bin/env python3
"""Smoke test of the built workbook in a real browser: every session page, every sheet (keys 1-9, 0), several window
sizes. Reports script errors, panels running off the right edge and panels squeezed too small.

    pip install playwright && python -m playwright install chromium      # once (dev only)
    python ibt_report.py <telemetry folder> -o reports --no-open            # build first
    python devtools/check_workbook.py reports                               # then check

Exit code 0 = clean, 1 = problems found.
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

SIZES = [("16:9 1920x1080", 1920, 1080, 1), ("16:9 1280x800", 1280, 800, 1), ("8:9 960x1080", 960, 1080, 1),
         ("32:9 5120x1440", 5120, 1440, 1), ("32:9 at 125 % zoom", 4096, 1152, 1.25)]
SHEET_KEYS = "1234567890"
PROBE = """() => {
  const W = innerWidth, panels = [...document.querySelectorAll('.sheet.on .panel')].filter(p => p.offsetParent);
  return {sheet: document.body.dataset.sheet,
          off: panels.concat([...document.querySelectorAll('header > *')]).filter(e => e.offsetParent && e.getBoundingClientRect().right > W + 1).map(e => e.id || e.className),
          tiny: panels.map(p => { const r = p.getBoundingClientRect(); return [p.id, Math.round(r.width), Math.round(r.height)]; }).filter(x => x[1] < 200 || x[2] < 80)};
}"""


async def check(out: Path) -> int:
    from playwright.async_api import async_playwright
    pages = sorted((out / "sessions").glob("*.html"))
    if not pages:
        print(f"no session pages in {out / 'sessions'}: build the workbook first")
        return 1
    problems = 0
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        for name, w, h, dsf in SIZES:
            ctx = await browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dsf)
            page = await ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            await page.add_init_script("try { localStorage.setItem('ibt-guide-seen', '1') } catch (e) {}")
            issues = []
            for f in pages:
                await page.goto(f.resolve().as_uri())
                await page.wait_for_timeout(1000)
                for k in SHEET_KEYS:
                    await page.keyboard.press(k)
                    await page.wait_for_timeout(400)
                    r = await page.evaluate(PROBE)
                    if r["off"] or r["tiny"]:
                        issues.append(f"{f.stem[:40]} · {r['sheet']}: off-screen {r['off']} small {r['tiny']}")
            problems += len(issues) + len(errors)
            print(f"{name:22s} {'ok' if not issues and not errors else f'{len(issues)} layout, {len(errors)} script errors'}")
            for line in issues[:10] + errors[:10]:
                print("   ", line)
            await ctx.close()
        await browser.close()
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(check(Path(sys.argv[1] if len(sys.argv) > 1 else "reports"))))
