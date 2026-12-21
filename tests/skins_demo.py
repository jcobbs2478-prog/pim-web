"""Pictures every skin at iPhone and iPad size in demo mode, and checks the skin picker works.

Usage: python tests/skins_demo.py <base url> <screenshot folder>
Checks: the picker opens from the Lists sheet, tapping a tile switches the page at once, the choice survives a
reload, every skin paints its own background, and there are no JavaScript or Content-Security-Policy errors.
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

base, shots = sys.argv[1].rstrip('/') + '/', Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SKINS = ["classic", "sky", "coral", "sage", "lavender", "midnight", "aurora"]
results, errors = [], []


def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""))


def watch(pg):
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME)
    pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme="light")
    watch(pg)
    pg.goto(base + "?demo=1")
    pg.wait_for_selector(".row")
    check("starts in Classic", pg.evaluate("document.documentElement.dataset.skin") == "classic")
    pg.click(".tab:has-text('Lists')")
    pg.click("#sheet .link:has-text('Skin')")
    pg.wait_for_selector(".skin-tile")
    check("picker shows seven skins", pg.locator(".skin-tile").count() == 7, str(pg.locator(".skin-tile").count()))
    pg.locator(".skin-tile", has_text="iCloud Sky").click()
    check("tapping a tile switches at once", pg.evaluate("document.documentElement.dataset.skin") == "sky")
    check("the tapped tile is marked in use", pg.locator(".skin-tile.on", has_text="iCloud Sky").count() == 1)
    pg.screenshot(path=str(shots / "phone-picker.png"))
    pg.reload()
    pg.wait_for_selector(".row")
    check("choice survives a reload", pg.evaluate("document.documentElement.dataset.skin") == "sky")

    seen = set()
    for s in SKINS:
        pg.evaluate(f"window.PIMSkins.set('{s}')")
        pg.goto(base + "?demo=1")
        pg.wait_for_selector(".row")
        bg = pg.evaluate("getComputedStyle(document.documentElement, '::before').backgroundImage + '|' + getComputedStyle(document.querySelector('#main')).backgroundColor")
        seen.add(bg)
        pg.screenshot(path=str(shots / f"phone-{s}.png"))
    check("every skin paints differently", len(seen) == len(SKINS), f"{len(seen)} distinct")

    pad = b.new_page(viewport={"width": 1180, "height": 820}, device_scale_factor=2, has_touch=True, color_scheme="light")
    watch(pad)
    for s in SKINS:
        pad.goto(base + "?demo=1")
        pad.evaluate(f"window.PIMSkins.set('{s}')")
        pad.goto(base + "?demo=1")
        pad.wait_for_selector(".row")
        pad.locator(".row", has_text="Weekly team sync").click()
        pad.wait_for_selector(".d-title")
        pad.screenshot(path=str(shots / f"ipad-{s}.png"))
    pad.click(".skin-open")
    pad.wait_for_selector(".skin-tile")
    pad.screenshot(path=str(shots / "ipad-picker.png"))
    check("iPad sidebar opens the picker", pad.locator(".skin-tile").count() == 7)
    check("no JavaScript or CSP errors", not errors, "; ".join(errors[:3]))
    b.close()

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
