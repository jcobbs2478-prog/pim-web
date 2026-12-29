"""The phone's saved copy survives a full localStorage (2026-12-29). Usage: python tests/ui_storage.py <base url>
Runs the real store.js in Chrome: with localStorage refusing the save (as Safari does past ~5 MB), the list must still
come back after a relaunch, from IndexedDB, and no problem may be reported."""
import sys
from playwright.sync_api import sync_playwright
base = sys.argv[1].rstrip('/') + '/'
ok = []
def check(n, c, d=""): ok.append(c); print(("PASS " if c else "FAIL ") + n + (f"  ({d})" if d else ""))
FULL = "Storage.prototype._set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'pim.state' && v.length > 2000) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } return this._set(k, v); };"
RUN = """async (mode) => {
  const { Store } = await import('/js/store.js');
  const s = new Store(); s.sync = async () => {}; await s.ready;
  if (mode === 'write') {
    s.data.lists = [{ Id: 'g', Name: 'Groceries', IsInbox: false, SortOrder: 1, Sections: [] }];
    const t = s.addTask('My grocery list', { listId: 'g' });
    t.Items = Array.from({ length: 150 }, (_, i) => ({ Id: 'i' + i, Title: (i === 0 ? 'Crest toothpaste ' : 'Item ') + i + ' ' + 'x'.repeat(40), Done: false }));
    s.persist(); await s.idbWrite;
  }
  const t = s.data.tasks[0];
  return { items: t ? t.Items.length : 0, first: t?.Items[0]?.Title ?? '', ls: localStorage.getItem('pim.state') === null ? 'none' : 'kept',
           problem: s.storageProblem, idb: s.idbProblem, device: s.device.id };
}"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe")
    ctx = b.new_context(); ctx.add_init_script(FULL)
    pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(base + "?demo=1")                                         # same origin; demo mode keeps the page itself from syncing
    w = pg.evaluate(RUN, "write")
    check("full localStorage: save reports no problem (IndexedDB took it)", w["problem"] is None and w["idb"] is None, str(w))
    check("full localStorage: stale localStorage copy removed", w["ls"] == "none", str(w))
    pg.reload()                                                        # the relaunch
    r = pg.evaluate(RUN, "read")
    check("relaunch: list comes back from IndexedDB", r["items"] == 150 and r["first"].startswith("Crest"), str(r))
    check("relaunch: same device id", r["device"] == w["device"], f"{w['device']} {r['device']}")
    ctx.close()
    ctx2 = b.new_context(); pg2 = ctx2.new_page(); pg2.goto(base + "?demo=1")
    w2 = pg2.evaluate(RUN, "write"); pg2.reload(); r2 = pg2.evaluate(RUN, "read")
    check("normal storage: both copies kept, list back", w2["ls"] == "kept" and r2["items"] == 150 and r2["problem"] is None, f"{w2} {r2}")
    ctx3 = b.new_context(); pg3 = ctx3.new_page(); pg3.goto(base + "?demo=1")
    big = pg3.evaluate("""async () => {
      const { Store } = await import('/js/store.js');
      const s = new Store(); s.sync = async () => {}; await s.ready;
      s.data.tasks = [{ Id: 't', ListId: 'inbox', Title: 'big', Notes: 'x'.repeat(1_600_000), Items: [] }];
      s.persist(); await s.idbWrite;
      localStorage.setItem('pim.auth.test', 'y'.repeat(500_000));   // room is left for the sign-in
      const s2 = new Store(); s2.sync = async () => {}; await s2.ready;
      return { ls: localStorage.getItem('pim.state') === null, back: s2.data.tasks[0]?.Notes.length, problem: s.storageProblem };
    }""")
    check("very large state: kept in IndexedDB only, localStorage left free", big["ls"] and big["back"] == 1_600_000 and big["problem"] is None, str(big))
    check("no page errors", not errors, "; ".join(errors))
    b.close()
print(f"{sum(ok)} passed, {len(ok) - sum(ok)} failed"); sys.exit(0 if all(ok) else 1)
