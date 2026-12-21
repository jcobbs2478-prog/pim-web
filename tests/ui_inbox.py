"""Inbox buttons and the reminder pop-up, in demo mode. Usage: python tests/ui_inbox.py <base url> <screenshot folder>"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

base, shots = sys.argv[1].rstrip('/') + '/', Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
ok_all = []
def check(name, ok, detail=""):
    ok_all.append(ok); print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME)
    errors = []
    pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pg.goto(base + "?demo=1")
    pg.wait_for_selector(".row")
    pg.locator(".tab", has_text="Inbox").click()
    check("inbox has both buttons", pg.locator(".inbox-bar .chip").count() == 2)
    check("inbox rows show a goes-to label", pg.locator(".file-chip").count() >= 1, f"{pg.locator('.file-chip').count()}")
    pg.screenshot(path=str(shots / "inbox-1.png"))
    pg.locator(".file-chip").first.click()
    check("tapping the label opens the list chooser", pg.locator(".sheet-head span", has_text="Move to").count() == 1)
    pg.locator(".sheet-item", has_text="Work").first.click()
    check("chosen list is shown, highlighted", pg.locator(".file-chip.chosen", has_text="Work").count() == 1)
    pg.screenshot(path=str(shots / "inbox-2-chosen.png"))
    n = pg.locator(".row").count()
    pg.locator(".inbox-bar .chip", has_text="File").click()
    check("file asks first", pg.locator(".sheet-head span", has_text="File 1 task").count() == 1)
    pg.screenshot(path=str(shots / "inbox-3-confirm.png"))
    pg.locator(".chip", has_text="File them").click()
    check("filed task left the inbox", pg.locator(".row").count() == n - 1, f"{n} -> {pg.locator('.row').count()}")
    pg.evaluate("window.__pimShowReminder({Id:'t', Title:'Go to the grocery store to get water and groceries', StartDate:new Date().toISOString(), IsAllDay:false})")
    check("reminder pop-up shows its three buttons", pg.locator(".reminder .chip").count() == 3)
    pg.screenshot(path=str(shots / "reminder-popup.png"))
    pg.locator(".reminder .chip", has_text="Dismiss").click()
    check("dismiss closes it", pg.locator(".reminder").count() == 0)
    check("no JavaScript or CSP errors", not errors, "; ".join(errors)[:300])
    b.close()
sys.exit(0 if all(ok_all) else 1)
