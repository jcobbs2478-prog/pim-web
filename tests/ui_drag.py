"""Drag to reorder in demo mode (tasks in a list, checklist items, lists), with a real pointer. Usage: python tests/ui_drag.py <base url> <shots>"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
base, shots = sys.argv[1].rstrip('/') + '/', Path(sys.argv[2]); shots.mkdir(parents=True, exist_ok=True)
ok = []
def check(n, c, d=""): ok.append(c); print(("PASS " if c else "FAIL ") + n + (f"  ({d})" if d else ""))
def drag(pg, grip, target, below=True):
    a, b = grip.bounding_box(), target.bounding_box()
    pg.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2); pg.mouse.down()
    y = b["y"] + b["height"] * (0.8 if below else 0.2)
    for k in range(1, 13): pg.mouse.move(a["x"] + 4, a["y"] + (y - a["y"]) * k / 12); pg.wait_for_timeout(20)
    pg.mouse.up(); pg.wait_for_timeout(300)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe")
    errors = []
    pg = b.new_page(viewport={"width": 1180, "height": 820})          # iPad size: sidebar visible
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(base + "?demo=1"); pg.wait_for_selector(".row")
    pg.locator(".nav-item", has_text="Personal").click()
    titles = lambda: pg.locator("#list .row-title").all_inner_texts()
    before = titles()
    drag(pg, pg.locator("#list .row .grip").first, pg.locator("#list .row").nth(len(before) - 1), below=True)
    after = titles()
    check("task: first dragged to the bottom", after == before[1:] + before[:1], f"{before} -> {after}")
    pg.screenshot(path=str(shots / "drag-1-tasks.png"))
    navs = lambda: pg.locator("#sidebar .nav-item[data-list] .nav-label").all_inner_texts()
    n0 = navs()
    drag(pg, pg.locator("#sidebar .nav-item[data-list] .grip").last, pg.locator("#sidebar .nav-item[data-list]").first, below=False)
    check("list: last dragged to the top", navs() == n0[-1:] + n0[:-1], f"{n0} -> {navs()}")
    pg.locator(".row", has_text="Pick up groceries").click()
    items = lambda: pg.locator("#detail .item span:not(.grip)").all_inner_texts()
    i0 = items()
    drag(pg, pg.locator("#detail .item .grip").nth(2), pg.locator("#detail .item").first, below=False)
    check("checklist: last item dragged to the top", items() == i0[-1:] + i0[:-1], f"{i0} -> {items()}")
    check("grip does not tick the item", pg.locator("#detail .item.done").count() == 1)
    i1 = items()
    box = pg.locator("#detail .item .pos").nth(2)
    box.click(); box.fill("1"); box.press("Enter"); pg.wait_for_timeout(300)
    check("number box: 1 typed at item 3 moves it to the top", items() == i1[2:3] + i1[:2], f"{i1} -> {items()}")
    check("number box does not tick the item", pg.locator("#detail .item.done").count() == 1)
    check("number boxes renumber 1..n", pg.locator("#detail .item .pos").evaluate_all("b => b.map(x => x.value)") == ["1", "2", "3"])
    pg.screenshot(path=str(shots / "drag-2-checklist.png"))
    check("no JavaScript errors", not errors, "; ".join(errors)[:200])
    b.close()
sys.exit(0 if all(ok) else 1)
