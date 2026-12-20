"""Drives the page in demo mode (no sign-in, no sync) in real Chrome at iPhone and iPad sizes.

Usage: python tests/ui_demo.py <base url> <screenshot folder>
Checks the screens render, Quick add adds a task, ticking a repeating task leaves a completed copy and moves the
task on, the details pane edits a title, and there are no JavaScript or Content-Security-Policy errors.
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

base, shots = sys.argv[1].rstrip('/') + '/', Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""))


with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME)
    errors = []

    # ---- iPhone size
    pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pg.goto(base + "?demo=1")
    pg.wait_for_selector(".row")
    check("today view lists tasks", pg.locator(".row").count() >= 4, f"{pg.locator('.row').count()} rows")
    check("overdue section shown", pg.locator(".sec", has_text="Overdue").count() == 1)
    pg.screenshot(path=str(shots / "phone-1-today.png"))

    pg.fill("#quick-input", "Book flights")
    pg.keyboard.press("Enter")
    check("quick add adds to today", pg.locator(".row-title", has_text="Book flights").count() == 1)

    run = pg.locator(".row", has_text="Morning run")
    run.locator(".check").click()
    pg.wait_for_timeout(200)
    data = pg.evaluate("JSON.parse(JSON.stringify(window.__pimStore.data))")
    runs = [t for t in data["tasks"] if t["Title"] == "Morning run"]
    check("repeating task: completed copy + moved to tomorrow",
          len(runs) == 2 and sum(t["Completed"] for t in runs) == 1 and any(not t["Completed"] and t["Repeat"] == "FREQ=DAILY" for t in runs),
          str([(t["Completed"], t["StartDate"]) for t in runs]))

    pg.locator(".row", has_text="Pick up groceries").click()
    pg.wait_for_selector(".d-title")
    pg.screenshot(path=str(shots / "phone-2-detail.png"))
    pg.fill(".d-title", "Pick up groceries and flowers")
    pg.locator(".d-title").blur()
    pg.click("text=‹ Back")
    check("detail edit saved", pg.locator(".row-title", has_text="Pick up groceries and flowers").count() == 1)

    # Reminder field: a timed task gets a reminder; the hint says when it rings; the row shows a bell.
    pg.click(".tab:has-text('Next 7')")
    pg.locator(".row", has_text="Dentist").click()
    pg.wait_for_selector(".d-title")
    rem = pg.locator(".field:has(.f-label:text-is('Reminder')) select")
    check("reminder field shown, off by default", rem.count() == 1 and rem.input_value() == "")
    rem.select_option(label="15 minutes before")
    pg.wait_for_timeout(150)
    dent = pg.evaluate("window.__pimStore.data.tasks.find(t => t.Title === 'Dentist').ReminderMinutes")
    check("reminder saved on the task", dent == 15, str(dent))
    check("reminder hint says when it rings", pg.locator(".hint", has_text="Rings on your iPhone").count() == 1)
    pg.screenshot(path=str(shots / "phone-9-reminder.png"))
    pg.click("text=‹ Back")
    check("row shows a bell", "\U0001F514" in pg.locator(".row", has_text="Dentist").inner_text())
    pg.click(".tab:has-text('Today')")

    pg.click(".tab:has-text('Lists')")
    pg.wait_for_selector(".sheet-card")
    pg.screenshot(path=str(shots / "phone-3-lists.png"))
    pg.click(".sheet-item:has-text('Home Projects')")
    check("lists sheet opens a list", pg.inner_text("#view-title") == "Home Projects")

    # Habits: the tab, an auto check-in, a manual amount, the month sheet, and Today's habit section.
    pg.click(".tab:has-text('Habits')")
    pg.wait_for_selector(".hrow")
    check("habits tab lists the habits", pg.locator(".hrow").count() == 3, f"{pg.locator('.hrow').count()} rows")
    pg.screenshot(path=str(shots / "phone-4-habits.png"))
    val = lambda name: pg.evaluate("n => { const s = window.__pimStore, h = s.data.habits.find(x => x.Name === n), d = new Date(); const id = h.Id + ':' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); return s.data.checkIns.find(c => c.Id === id)?.Value ?? 0; }", name)
    w0 = val("Drink water")
    pg.locator(".hrow", has_text="Drink water").locator(".hcheck").click()
    check("auto habit: a tap adds one", val("Drink water") == w0 + 1, f"{w0} -> {val('Drink water')}")
    pg.locator(".hrow", has_text="Read").locator(".hcheck").click()
    pg.wait_for_selector(".amount")
    pg.screenshot(path=str(shots / "phone-5-amount.png"))
    pg.click(".sheet-card .chip:has-text('+5')")
    check("manual habit: the amount sheet adds 5", val("Read") == 5, str(val("Read")))
    pg.locator(".hrow", has_text="Exercise").locator(".row-title").click()
    pg.wait_for_selector(".cal")
    check("habit month sheet shows a calendar", pg.locator(".cal .hcheck").count() >= 1)
    pg.screenshot(path=str(shots / "phone-6-habit-month.png"))
    pg.click(".sheet-head .link")
    pg.click(".tab:has-text('Today')")
    check("today shows the habits section", pg.locator(".sec", has_text="Habits").count() == 1 and pg.locator(".hrow").count() >= 2)
    pg.screenshot(path=str(shots / "phone-7-today-habits.png"))

    # ---- month view
    pg.click(".tab:has-text('Month')")
    check("month tab shows a month grid", pg.locator(".mday").count() >= 28 and pg.is_visible(".tab:has-text('Lists')"))
    dotted = pg.locator(".mday:has(.mdots i)")
    if dotted.count():
        dotted.first.click()
        check("month: tapping a day lists its tasks", pg.locator("#list .row").count() >= 1)
    pg.click("#list .cal-nav .link >> nth=1")
    check("month: next month works", pg.locator("#list .cal-nav span").inner_text() != "")
    pg.screenshot(path=str(shots / "phone-8-month.png"))
    pg.click(".tab:has-text('Today')")

    # ---- iPad size
    pad = b.new_page(viewport={"width": 1180, "height": 820}, device_scale_factor=2, has_touch=True)
    pad.on("pageerror", lambda e: errors.append(str(e)))
    pad.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pad.goto(base + "?demo=1")
    pad.wait_for_selector(".row")
    check("iPad shows sidebar, hides tabs", pad.is_visible("#sidebar") and not pad.is_visible("#tabs"))
    check("iPad sidebar: Completed and Trash show counts", all(pad.locator(".nav-item", has_text=n).locator(".count").count() == 1 for n in ("Completed", "Trash")))
    check("iPad sidebar has Habits", pad.locator(".nav-item", has_text="Habits").count() == 1)
    pad.click(".nav-item:has-text('Today')")
    pad.locator(".row", has_text="Weekly team sync").click()
    pad.wait_for_selector(".d-title")
    check("iPad details open beside the list", pad.is_visible("#detail") and pad.is_visible("#list"))
    pad.screenshot(path=str(shots / "ipad-1-today-detail.png"))

    check("no JavaScript or CSP errors", not errors, "; ".join(errors[:3]))
    b.close()

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
