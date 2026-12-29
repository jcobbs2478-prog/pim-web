// The phone or iPad as a sync device, working exactly like PIM's SyncService on the PCs:
//   1. read every other device's newest file from OneDrive\Apps\PIM Sync\devices (network, may take a moment)
//   2. then, in one go with no waiting: stamp local edits, merge the others, rebuild the task list
//   3. upload this device's own edits as a NEW file devices\<name>-<id>\v<time>.json and keep the newest two
// Step 2 never awaits, so an edit made while step 1 is downloading can never be lost or mistaken.
import * as E from './engine.js';
import * as G from './graph.js';
import * as D from './dates.js';
import * as H from './habits.js';

const KEY = 'pim.state';          // { device, replica, data, others (eTags only), lastOwn, pending } kept together so they never disagree
const emptyData = () => ({ lists: [], tasks: [], habits: [], checkIns: [], focus: [] });
const SORT_STEP = 2 ** 32;
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  return 'Web';
}

/**
 * The state kept on this device. If it cannot be read (damaged or half-written), it is set aside under another
 * key rather than thrown away, and the page starts clean: it would otherwise stay blank on every launch.
 */
function loadSaved() {
  let text = null;
  try {
    text = localStorage.getItem(KEY);
    const saved = JSON.parse(text || 'null');
    if (saved !== null && (typeof saved !== 'object' || Array.isArray(saved))) throw new Error('not an object');
    return saved;
  } catch {
    try { localStorage.setItem(KEY + '.unreadable', text ?? ''); localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
    return null;
  }
}

// ---- IndexedDB: the main copy kept on this device (2026-12-29) --------------------------------------------------
// localStorage holds only ~5 MB on Safari, and a save that does not fit fails. That is how the grocery list was lost: the
// phone kept relaunching from an old copy. IndexedDB holds hundreds of MB. Every save goes to both; at start the page
// shows the localStorage copy at once, then takes the IndexedDB copy if it is newer (each save has a sequence number).
const DB = 'pim', OS = 'state', LS_LIMIT = 1_500_000;   // characters; about 3 MB of Safari's 5 MB
function idb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no IndexedDB')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(OS);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(db) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(OS, 'readonly').objectStore(OS).get(KEY);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(db, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OS, 'readwrite');
    tx.objectStore(OS).put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
  });
}

export class Store extends EventTarget {
  constructor({ demo = false } = {}) {
    super();
    this.demo = demo;
    const saved = demo ? null : loadSaved();
    this.status = { state: 'idle', text: '' };
    this.adopt(saved);
    this.version = 0;
    this.running = false;
    this.again = false;
    this.timer = null;
    this.skipped = {};                      // device folder or file -> why its newest file was not merged
    this.missed = {};                       // device folder or file -> its newest file could not be downloaded this pass
    this.db = null;
    this.idbProblem = null;
    this.lsProblem = null;
    this.ready = demo ? Promise.resolve() : this.loadIdb();   // sync and every IndexedDB write wait for this
  }

  /** Takes a saved state (or none) as this device's state. */
  adopt(saved) {
    this.seq = saved?.seq ?? 0;             // goes up with every save, so the newer of the two saved copies can be told
    this.device = saved?.device ?? this.device ?? { id: newId().slice(0, 8), name: deviceName() };
    this.replica = saved?.replica ?? E.newReplica(this.device.id, this.device.name);
    this.data = { ...emptyData(), ...(saved?.data ?? {}) };
    // device folder or file -> { etag, replica }. Only the eTags are kept on the device: the full copies of every other
    // device's file came to ~6-7 MB, over Safari's 5 MB, so saving failed silently and a relaunched app came back with an
    // old list (2026-12-29). Their contents are already merged into this.replica, which is what is kept.
    this.others = Object.fromEntries(Object.entries(saved?.others ?? {}).map(([k, v]) => [k, { etag: v?.etag }]));
    this.lastOwn = saved?.lastOwn ?? '';   // name of this device's newest file in OneDrive that this.replica includes
    this.storageProblem = null;
    this.pending = saved?.pending ?? false;
    // A replica saved by the previous version: drop records it did not know (habits it may have marked deleted by
    // mistake); the next sync brings the real ones back from the PCs' files, and this device republishes.
    if (E.upgrade(this.replica)) this.pending = true;
    this.clock = new E.SyncClock(this.device.id);
    this.clock.observe(this.replica.MaxT);
  }

  /** Opens IndexedDB and takes its copy if it is newer than the localStorage one the page started with. */
  async loadIdb() {
    try {
      this.db = await idb();
      const saved = await idbGet(this.db);
      if (saved && typeof saved === 'object' && (saved.seq ?? 0) > this.seq) {
        this.adopt(saved);
        this.emit('data');
      } else if (!saved && this.seq > 0) {
        await idbPut(this.db, this.snapshot());   // first start with IndexedDB: copy the localStorage state over
      }
    } catch (e) {
      this.db = null;
      this.idbProblem = e?.name || String(e);
    }
  }

  snapshot() {
    const others = Object.fromEntries(Object.entries(this.others).map(([k, v]) => [k, { etag: v.etag }]));
    return { seq: this.seq, device: this.device, replica: this.replica, data: this.data, others, lastOwn: this.lastOwn, pending: this.pending };
  }

  get base() { return `${this.device.name.replace(/[^A-Za-z0-9_-]/g, '_')}-${this.device.id}`; }

  persist() {
    if (this.demo) return;
    this.seq++;
    const snap = this.snapshot();
    const text = JSON.stringify(snap);
    // Past LS_LIMIT the localStorage copy is left to IndexedDB alone, so localStorage keeps room for the Microsoft
    // sign-in (auth.js saves it there; a full localStorage would make every sign-in fail).
    if (this.db && text.length > LS_LIMIT) this.lsProblem = 'too big for localStorage';
    else try { localStorage.setItem(KEY, text); this.lsProblem = null; }
    catch (e) { this.lsProblem = e.name; }
    // IndexedDB gets a copy of the same moment (a structured clone, taken now), after it has finished loading.
    const copy = JSON.parse(text);
    this.idbWrite = (this.idbWrite ?? Promise.resolve()).then(() => this.ready).then(async () => {
      if (!this.db) return;
      try {
        await idbPut(this.db, copy);
        this.idbProblem = null;
        // localStorage could not hold it: drop its older copy so a relaunch never starts from it.
        if (this.lsProblem) try { localStorage.removeItem(KEY); } catch { /* nothing to do */ }
      } catch (e) { this.idbProblem = e?.name || String(e); }
      this.checkStorage();
    });
    this.checkStorage();
  }

  /** A problem only when neither copy could be saved. The edit is still in memory and syncs; only the offline copy is behind. */
  checkStorage() {
    const was = this.storageProblem;
    this.storageProblem = this.lsProblem && (this.idbProblem || !this.db) ? (this.lsProblem) : null;
    if (this.storageProblem && !was) this.setStatus('problem', `Could not keep a copy on this device: ${this.storageProblem}`);
  }

  emit(kind) { this.dispatchEvent(new Event(kind)); }
  setStatus(state, text) { this.status = { state, text }; this.emit('status'); }

  /** Call after any edit: saves now, syncs shortly after (several quick edits become one upload). */
  changed() {
    this.persist();
    this.emit('data');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 800);
  }

  // ---- sync ----------------------------------------------------------------------------------------

  async sync() {
    if (this.demo) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    await this.ready;                                                  // never sync from the older of the two saved copies
    this.setStatus('syncing', 'Syncing...');
    try {
      const fetched = await this.fetchOthers();                       // 1. network
      for (const [k, v] of Object.entries(fetched)) { this.others[k] = v; if (v.ownName) this.lastOwn = v.ownName; } // 2. no awaits from here...
      const local = E.stampLocal(this.replica, this.data, this.clock);
      if (local) { this.pending = true; this.version++; }
      let incoming = false;
      for (const o of Object.values(this.others)) if (o.replica) incoming = E.merge(this.replica, o.replica) || incoming;
      this.clock.observe(this.replica.MaxT);
      if (incoming) this.data = E.materialize(this.replica);
      this.persist();                                                   // ...to here
      if (incoming) this.emit('data');
      if (this.pending) await this.publish();                          // 3. upload own edits
      const n = Object.keys(this.others).filter(k => k !== 'self').length, bad = Object.keys(this.skipped).length, miss = Object.keys(this.missed).length;
      if (this.storageProblem) { this.setStatus('problem', `Synced, but this device could not keep a copy (${this.storageProblem}). Keep the app open until this clears.`); return; }
      if (miss) { this.setStatus('problem', `Not up to date: changes from ${miss} other device${miss === 1 ? '' : 's'} could not be downloaded (weak signal?). Trying again every 15 seconds.`); return; }
      this.setStatus('synced', `Synced ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${n} other device${n === 1 ? '' : 's'}${bad ? ` (${bad} unreadable file${bad === 1 ? '' : 's'} skipped)` : ''}`);
    } catch (e) {
      if (e instanceof G.SignInNeeded) this.setStatus('signin', 'Sign in to sync');
      else this.setStatus(navigator.onLine ? 'problem' : 'offline', navigator.onLine ? `Sync problem: ${e.message}` : 'Offline - changes are kept and sync later');
    } finally {
      this.running = false;
      if (this.again) { this.again = false; this.sync(); }
    }
  }

  /** Newest file of every other device whose content changed since last time (by eTag). */
  async fetchOthers() {
    const out = {};
    for (const item of await G.children('devices')) {
      let key = null, file = null;
      if (item.folder && item.name === this.base) {
        // This device's own newest file, if it is newer than what this device has kept: edits it uploaded but could not
        // keep (storage full, or the app was closed before saving) come back from there.
        const versions = (await G.children(`devices/${item.name}`)).filter(v => v.file && /^v\d+\.json$/.test(v.name)).sort((a, b) => E.ordinal(b.name, a.name));
        if (!versions[0] || E.ordinal(versions[0].name, this.lastOwn) <= 0) continue;
        key = 'self'; file = versions[0];
      } else if (item.folder) {
        const versions = (await G.children(`devices/${item.name}`)).filter(v => v.file && /^v\d+\.json$/.test(v.name)).sort((a, b) => E.ordinal(b.name, a.name));
        key = item.name; file = versions[0];
      } else if (item.file && item.name.endsWith('.json') && item.name !== `${this.base}.json`) {
        key = item.name; file = item;
      }
      if (!file || this.others[key]?.etag === file.eTag) continue;
      try {
        const replica = JSON.parse(await G.download(file.downloadUrl));
        const why = E.problem(replica);
        if (why) { this.skipped[key] = why; continue; }                 // a bad file is skipped and reported, never merged
        delete this.skipped[key];
        out[key] = key === 'self' ? { etag: file.eTag, replica, ownName: file.name } : { etag: file.eTag, replica };
        delete this.missed[key];
      } catch {
        // half-arrived, just deleted, or a weak signal: next pass tries again. Counted, so the page never claims to be
        // up to date while another device's newer changes are still missing (2026-12-29, at the store).
        this.missed[key] = true;
      }
    }
    return out;
  }

  async publish() {
    const ver = this.version;
    const snapshot = JSON.stringify({ ...this.replica, Device: this.device.id, DeviceName: this.device.name, WrittenUtc: new Date().toISOString() });
    const n = new Date(), p = (x, l = 2) => String(x).padStart(l, '0');
    const name = `v${n.getUTCFullYear()}${p(n.getUTCMonth() + 1)}${p(n.getUTCDate())}${p(n.getUTCHours())}${p(n.getUTCMinutes())}${p(n.getUTCSeconds())}${p(n.getUTCMilliseconds(), 3)}.json`;
    const folder = `devices/${this.base}`;
    await G.put(`${folder}/${name}`, snapshot);
    this.lastOwn = name;
    const old = (await G.children(folder)).map(i => i.name).filter(x => /^v\d+\.json$/.test(x)).sort((a, b) => E.ordinal(b, a)).slice(2);
    for (const x of old) await G.remove(`${folder}/${x}`);
    if (this.version === ver) { this.pending = false; this.persist(); }
  }

  // ---- queries -------------------------------------------------------------------------------------

  get lists() { return [...this.data.lists].sort((a, b) => (b.IsInbox - a.IsInbox) || (a.SortOrder - b.SortOrder)); }
  get inbox() { return this.data.lists.find(l => l.IsInbox) ?? { Id: 'inbox', Name: 'Inbox' }; }
  list(id) { return this.data.lists.find(l => l.Id === id); }
  task(id) { return this.data.tasks.find(t => t.Id === id); }
  get live() { return this.data.tasks.filter(t => !t.Deleted); }
  get open() { return this.live.filter(t => !t.Completed); }

  // ---- commands ------------------------------------------------------------------------------------

  addTask(title, { listId, start } = {}) {
    const ListId = listId && this.list(listId) ? listId : this.inbox.Id;
    const order = Math.max(0, ...this.data.tasks.filter(t => t.ListId === ListId).map(t => t.SortOrder || 0)) + SORT_STEP;
    const now = D.nowString();
    const t = {
      Id: newId(), ListId, SectionId: null, Title: title, Notes: '', Priority: 0, Completed: false, CompletedTime: null,
      StartDate: start ? D.format(D.startOfDay(start)) : null, DueDate: null, IsAllDay: true, Repeat: null, ReminderMinutes: null,
      Tags: [], Items: [], SortOrder: order, Created: now, Modified: now, Deleted: false,
    };
    this.data.tasks.push(t);
    this.changed();
    return t;
  }

  update(t, fields) {
    Object.assign(t, fields, { Modified: D.nowString() });
    this.changed();
  }

  /** Complete or reopen. A repeating task leaves a completed copy and moves to its next date, like PIM. */
  setCompleted(t, done) {
    const start = D.parse(t.StartDate);
    if (done && !t.Completed && t.Repeat && start) {
      const copy = E.clone(t);
      Object.assign(copy, { Id: newId(), Repeat: null, Completed: true, CompletedTime: D.nowString(), Items: copy.Items.map(i => ({ ...i, Id: newId() })) });
      this.data.tasks.push(copy);
      const next = D.nextOccurrence(start, t.Repeat), delta = next - start, due = D.parse(t.DueDate);
      Object.assign(t, { StartDate: D.format(next), DueDate: due ? D.format(new Date(+due + delta)) : null, Items: t.Items.map(i => ({ ...i, Done: false })) });
    } else {
      Object.assign(t, { Completed: done, CompletedTime: done ? D.nowString() : null });
    }
    t.Modified = D.nowString();
    this.changed();
  }

  // ---- Inbox buttons ----------------------------------------------------------------------------------

  /** Ids of every task this device knows, including ones deleted for good (their tombstones in the replica). */
  get knownTaskIds() {
    const ids = new Set(this.data.tasks.map(t => t.Id));
    for (const k of Object.keys(this.replica.Records)) if (k.startsWith('task:')) ids.add(k.slice(5));
    return ids;
  }

  /** Adds tasks that came from outside (already shaped as tasks). Each goes to the end of the Inbox. */
  addImported(tasks) {
    let order = Math.max(0, ...this.data.tasks.filter(t => t.ListId === this.inbox.Id).map(t => t.SortOrder || 0));
    for (const t of tasks) { t.ListId = this.inbox.Id; t.SortOrder = order += SORT_STEP; this.data.tasks.push(t); }
    if (tasks.length) this.changed();
  }

  // ---- drag to reorder (same numbering as PIM on the PC: SortOrder = (position + 1) x 2^32) ------------

  /** Gives the tasks the order of `ids` (the open tasks of one list, top to bottom). */
  reorderTasks(ids) {
    const now = D.nowString();
    ids.forEach((id, i) => { const t = this.task(id); if (t && t.SortOrder !== (i + 1) * SORT_STEP) Object.assign(t, { SortOrder: (i + 1) * SORT_STEP, Modified: now }); });
    this.changed();
  }

  /** Gives the lists (not the Inbox) the order of `ids`. */
  reorderLists(ids) {
    ids.forEach((id, i) => { const l = this.list(id); if (l) l.SortOrder = (i + 1) * SORT_STEP; });
    this.changed();
  }

  /** Moves each task to its list and clears its "file to" choice. */
  fileTasks(plan) {
    for (const { task, list } of plan) {
      const order = Math.max(0, ...this.data.tasks.filter(t => t.ListId === list.Id).map(t => t.SortOrder || 0)) + SORT_STEP;
      Object.assign(task, { ListId: list.Id, SectionId: null, SortOrder: order, FileTo: null, Modified: D.nowString() });
    }
    if (plan.length) this.changed();
  }

  // ---- habits (created and edited on the PC; checked in here) -----------------------------------------

  get habits() { return this.data.habits.filter(h => !h.Archived).sort((a, b) => (a.SortOrder || 0) - (b.SortOrder || 0)); }
  habit(id) { return this.data.habits.find(h => h.Id === id); }

  /** A tap on a habit's day. `manual` is the amount for "ask how much" habits. Returns true if the day was completed. */
  tapHabit(h, day, manual) { const done = H.tap(this.data, h, day, manual); this.changed(); return done; }
  setHabitDay(h, day, value, note) { H.set(this.data, h, day, value, note); this.changed(); }

  /** Moves a task to Trash (PIM's soft delete), so it can be restored on any device. */
  trash(t) { this.update(t, { Deleted: true }); }
  restore(t) { this.update(t, { Deleted: false, ListId: this.list(t.ListId) ? t.ListId : this.inbox.Id }); }
}
