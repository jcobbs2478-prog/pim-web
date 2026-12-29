// The sync merge rules, ported line for line from PIM's SyncEngine.cs (D:\AI\Projects\PIM\src\PIM\Services\Sync).
// A replica holds every task and list as fields, each with a stamp {v, t, d}: value, time (ms since 1970 UTC),
// device id. Merging keeps the newer stamp per field, so every device converges on the same data whatever order
// files arrive in. Records that disappear become tombstones via the "$del" field.
//
// The phone keeps tasks, lists, habits, check-ins and focus records as plain JSON objects with PIM's own field names (Id, Title, StartDate...),
// exactly as PIM serialises them, so untouched fields compare equal and are never re-stamped.
//
// Checklist items are records of their own ("item:taskId/itemId", fields Title, Done, Pos), not one field of the task
// (format 3, 2026-12-29). Before that a whole checklist was one field and the newer stamp won, so an edit made on a copy
// that was behind (the phone at the store) replaced the newer list and dropped items added elsewhere. Now an add, a
// tick, a rename, a delete and a move are each their own small edit, and none can undo another.

export const DEL = '$del';

// Which record kinds a replica's writer understands: 1 = lists and tasks, 2 = also habits, check-ins and focus
// records. A device must never delete what it cannot read, so records of a kind the writer did not know are
// ignored when its file is merged. Same rule as SyncEngine.Format in the C# PIM.
export const FORMAT = 3;
export const ITEM = 'item:';
const LEGACY = 'Items';      // the task field that held the whole checklist up to format 2; kept only as a marker
const POS_STEP = 1024;
const KINDS = [[], ['list:', 'task:'], ['list:', 'task:', 'habit:', 'checkin:', 'focus:'], ['list:', 'task:', 'habit:', 'checkin:', 'focus:', 'item:']];

/** True when a replica of `format` knows the kind of record `key`. A file without a Format field is format 1. */
export function knows(format, key) {
  const kinds = KINDS[Math.min(Math.max(format ?? 1, 0), KINDS.length - 1)];
  return kinds.some(k => key.startsWith(k));
}

/** Bring this device's own replica up to FORMAT: records the old version did not know are dropped (they come back from their authors' files). */
export function upgrade(r) {
  const f = r.Format ?? 1;
  if (f >= FORMAT) return false;
  for (const key of Object.keys(r.Records)) if (!knows(f, key)) delete r.Records[key];
  // Up to format 2 a checklist was the task's Items field: each item becomes its own record with that field's stamp,
  // so every device converting the same data gets the same records. The field stays as a marker (see mergeLegacyItems).
  for (const [key, rec] of Object.entries(r.Records)) {
    if (!key.startsWith('task:') || isDeleted(rec) || !rec[LEGACY]) continue;
    for (const [ik, irec] of itemsFromLegacy(key.slice(5), rec[LEGACY])) if (!r.Records[ik]) r.Records[ik] = irec;
  }
  r.Format = FORMAT;
  return true;
}

/**
 * Why a replica downloaded from OneDrive cannot be merged, or null when it is sound. Same rule as
 * SyncEngine.Problem in PIM: a file with a missing record or field would throw inside merge() on every pass and
 * stop sync until the file was replaced, and a file from a newer format may hold kinds this version cannot keep.
 */
export function problem(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'empty file';
  if ((r.Format ?? 1) > FORMAT) return 'unsupported format';
  if (!r.Records || typeof r.Records !== 'object' || Array.isArray(r.Records)) return 'no records';
  for (const [key, rec] of Object.entries(r.Records)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return `record ${key} is empty`;
    for (const [name, fv] of Object.entries(rec))
      if (!fv || typeof fv !== 'object' || typeof fv.t !== 'number' || typeof fv.d !== 'string') return `field ${key}.${name} is malformed`;
  }
  return null;
}

export function newReplica(device, deviceName) {
  return { Format: FORMAT, Device: device, DeviceName: deviceName, WrittenUtc: new Date().toISOString(), MaxT: 0, Records: {} };
}

/** Records of the working data, keyed "list:<Id>", "task:<Id>", "habit:<Id>", "checkin:<Id>", "focus:<Id>". */
export function flatten(data, r = null) {
  const map = new Map();
  for (const l of data.lists) map.set('list:' + l.Id, l);
  for (const t of data.tasks) {
    const { [LEGACY]: _items, ...task } = t;
    map.set('task:' + t.Id, task);
    flattenItems(map, t, r);
  }
  for (const h of data.habits ?? []) map.set('habit:' + h.Id, h);
  for (const c of data.checkIns ?? []) map.set('checkin:' + c.Id, c);
  for (const f of data.focus ?? []) map.set('focus:' + f.Id, f);
  return map;
}

export const itemKey = (taskId, itemId) => `${ITEM}${taskId}/${itemId}`;

function splitItemKey(key) {
  if (!key.startsWith(ITEM)) return null;
  const slash = key.indexOf('/', ITEM.length);
  return slash < 0 ? null : { task: key.slice(ITEM.length, slash), item: key.slice(slash + 1) };
}

const posOf = rec => (rec?.Pos && typeof rec.Pos.v === 'number' ? rec.Pos.v : 0);
/** Items sort by Pos, then by id, on every device alike (same rule as SyncEngine.ComparePos). */
const comparePos = (a, b) => (a.pos !== b.pos ? (a.pos < b.pos ? -1 : 1) : ordinal(a.id, b.id));

function randomId() { return [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''); }

/**
 * One record per checklist item. Pos keeps the replica's value for every item still in order relative to the others
 * (the longest run that is), so a move or an insert stamps only the items that actually moved.
 */
function flattenItems(map, t, r) {
  const items = Array.isArray(t[LEGACY]) ? t[LEGACY] : [];
  const seen = new Set();
  for (const i of items) { if (!i.Id || seen.has(i.Id)) i.Id = randomId(); seen.add(i.Id); }   // two items must never share a record
  const n = items.length;
  const old = items.map(i => {
    const rec = r?.Records?.[itemKey(t.Id, i.Id)];
    return rec && !isDeleted(rec) && rec.Pos && typeof rec.Pos.v === 'number' ? { pos: rec.Pos.v, id: i.Id } : null;
  });
  const keep = longestInOrder(old);
  let pos = old.map((o, k) => (keep[k] ? o.pos : null));
  if (!fillGaps(old, keep, pos)) pos = items.map((_, k) => (k + 1) * POS_STEP);   // no room between two items: renumber
  items.forEach((i, k) => { const { Id, ...rest } = i; map.set(itemKey(t.Id, Id), { ...rest, Pos: pos[k] }); });
}

function longestInOrder(old) {
  const n = old.length, len = new Array(n).fill(0), prev = new Array(n).fill(-1);
  let best = -1;
  for (let k = 0; k < n; k++) {
    if (!old[k]) continue;
    len[k] = 1;
    for (let j = 0; j < k; j++) if (old[j] && comparePos(old[j], old[k]) < 0 && len[j] + 1 > len[k]) { len[k] = len[j] + 1; prev[k] = j; }
    if (best < 0 || len[k] > len[best]) best = k;
  }
  const keep = new Array(n).fill(false);
  for (let k = best; k >= 0; k = prev[k]) keep[k] = true;
  return keep;
}

function fillGaps(old, keep, pos) {
  const n = keep.length;
  let k = 0;
  while (k < n) {
    if (keep[k]) { k++; continue; }
    let end = k;
    while (end < n && !keep[end]) end++;
    const lo = k > 0 ? old[k - 1].pos : null, hi = end < n ? old[end].pos : null, m = end - k;
    for (let j = 0; j < m; j++) {
      const p = lo !== null && hi !== null ? lo + (hi - lo) * (j + 1) / (m + 1)
        : lo !== null ? lo + (j + 1) * POS_STEP
        : hi !== null ? hi - (m - j) * POS_STEP
        : (j + 1) * POS_STEP;
      if ((lo !== null && !(p > lo)) || (hi !== null && !(p < hi)) || !isFinite(p)) return false;
      pos[k + j] = p;
    }
    k = end;
  }
  return true;
}

/** Item records made from a format-2 task's Items field, each field carrying that field's stamp. */
function itemsFromLegacy(taskId, fv) {
  const out = [];
  if (!Array.isArray(fv?.v)) return out;
  const seen = new Set();
  fv.v.forEach((o, k) => {
    if (!o || typeof o !== 'object' || typeof o.Id !== 'string' || !o.Id || seen.has(o.Id)) return;
    seen.add(o.Id);
    const rec = { [DEL]: { v: false, t: fv.t, d: fv.d }, Pos: { v: (k + 1) * POS_STEP, t: fv.t, d: fv.d } };
    for (const [name, v] of Object.entries(o)) if (name !== 'Id') rec[name] = { v: clone(v), t: fv.t, d: fv.d };
    out.push([itemKey(taskId, o.Id), rec]);
  });
  return out;
}

/**
 * A file from a device still on format 2 or older carries checklists as the task's Items field. Where that field is newer
 * than the one this replica last took in, it is an edit made on the old version: its items are taken in with its stamp,
 * and items it no longer has are deleted unless they were changed after it. Older fields are history already taken in.
 */
function mergeLegacyItems(into, other) {
  let changed = false;
  for (const [key, orec] of Object.entries(other.Records || {})) {
    if (!key.startsWith('task:') || isDeleted(orec) || !orec[LEGACY]) continue;
    const ofv = orec[LEGACY], mine = into.Records[key]?.[LEGACY];
    if (mine && compareStamp(mine, ofv) >= 0) continue;
    const taskId = key.slice(5), incoming = itemsFromLegacy(taskId, ofv), keys = new Set(incoming.map(([k]) => k));
    for (const [ik, irec] of incoming) {
      const have = into.Records[ik];
      if (!have) { into.Records[ik] = irec; changed = true; continue; }
      for (const [name, fv] of Object.entries(irec)) if (!have[name] || compareStamp(have[name], fv) < 0) { have[name] = fv; changed = true; }
    }
    const prefix = `${ITEM}${taskId}/`;
    for (const [ik, irec] of Object.entries(into.Records)) {
      if (!ik.startsWith(prefix) || keys.has(ik) || isDeleted(irec)) continue;
      if (Object.values(irec).some(f => compareStamp(f, ofv) >= 0)) continue;   // changed after the old device's edit
      irec[DEL] = { v: true, t: ofv.t, d: ofv.d };
      changed = true;
    }
  }
  return changed;
}

export function isDeleted(rec) {
  return !!rec && rec[DEL] !== undefined && rec[DEL].v === true;
}

/** Visible records as plain objects (deep copies), in key order like the C# version. */
export function materialize(r) {
  const lists = [], tasks = [], habits = [], checkIns = [], focus = [];
  const checklists = new Map();
  for (const [key, rec] of Object.entries(r.Records)) {
    const ik = splitItemKey(key);
    if (!ik || isDeleted(rec)) continue;
    const obj = { Id: ik.item };
    for (const [name, fv] of Object.entries(rec)) if (name !== DEL && name !== 'Pos') obj[name] = clone(fv.v);
    if (!checklists.has(ik.task)) checklists.set(ik.task, []);
    checklists.get(ik.task).push({ pos: posOf(rec), id: ik.item, obj });
  }
  for (const key of Object.keys(r.Records).sort(ordinal)) {
    const rec = r.Records[key];
    if (isDeleted(rec) || key.startsWith(ITEM)) continue;
    const obj = {};
    for (const [name, fv] of Object.entries(rec)) if (name !== DEL) obj[name] = clone(fv.v);
    if (key.startsWith('task:')) obj[LEGACY] = (checklists.get(key.slice(5)) ?? []).sort(comparePos).map(i => i.obj);   // never the old field
    if (key.startsWith('list:')) lists.push(obj);
    else if (key.startsWith('task:')) tasks.push(obj);
    else if (key.startsWith('habit:')) habits.push(obj);
    else if (key.startsWith('checkin:')) checkIns.push(obj);
    else if (key.startsWith('focus:')) focus.push(obj);
  }
  return { lists, tasks, habits, checkIns, focus };
}

/**
 * Stamps every field of `data` that differs from the replica, adds new records and tombstones records that
 * are gone. Returns true if the replica changed. One stamp per call, like SyncEngine.StampLocal.
 */
export function stampLocal(r, data, clock) {
  const current = flatten(data, r);
  let stamp = null;
  const next = () => (stamp ??= clock.next());
  let changed = false;
  for (const [key, obj] of current) {
    const rec = (r.Records[key] ??= {});
    const alive = rec[DEL] !== undefined && rec[DEL].v === false;
    if (!alive) { set(rec, DEL, false, next()); changed = true; }
    for (const [name, value] of Object.entries(obj)) {
      if (rec[name] !== undefined && jsonEq(rec[name].v, value)) continue;
      set(rec, name, clone(value), next());
      changed = true;
    }
  }
  for (const [key, rec] of Object.entries(r.Records)) {
    if (current.has(key) || isDeleted(rec) || !knows(FORMAT, key)) continue;   // never delete a kind this version cannot show
    set(rec, DEL, true, next());
    changed = true;
  }
  if (stamp) r.MaxT = Math.max(r.MaxT, stamp.t);
  return changed;
}

function set(rec, name, v, s) { rec[name] = { v, t: s.t, d: s.d }; }

/** Folds `other` into `into`: newer stamp wins per field. Returns true if anything changed. */
export function merge(into, other) {
  // Checklists from a device still on format 2 first, while this replica's marker still says what it had taken in.
  let changed = (other.Format ?? 1) < 3 && mergeLegacyItems(into, other);
  for (const [key, orec] of Object.entries(other.Records || {})) {
    if (!knows(other.Format, key)) continue;   // its writer did not know this kind, so cannot have changed it
    const rec = into.Records[key];
    if (!rec) { into.Records[key] = clone(orec); changed = true; continue; }
    for (const [name, ofv] of Object.entries(orec)) {
      const fv = rec[name];
      if (fv !== undefined && compareStamp(fv, ofv) >= 0) continue;
      rec[name] = clone(ofv);
      changed = true;
    }
  }
  into.MaxT = Math.max(into.MaxT, other.MaxT || 0);
  return changed;
}

/** Later time wins; the device id breaks an exact tie (ordinal comparison, as in C#). */
export function compareStamp(a, b) {
  if (a.t !== b.t) return a.t < b.t ? -1 : 1;
  return ordinal(a.d, b.d);
}

export function ordinal(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

/** Structural equality: numbers by value, strings by text, objects by keys, arrays by position. */
export function jsonEq(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => jsonEq(x, b[i]));
  }
  if (typeof a === 'object') {
    if (typeof b !== 'object' || Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && jsonEq(a[k], b[k]));
  }
  return a === b;
}

/** Order-independent text of a replica, for tests. */
export function fingerprint(r) {
  return Object.keys(r.Records).sort(ordinal).map(k =>
    k + '{' + Object.keys(r.Records[k]).sort(ordinal).map(n => {
      const fv = r.Records[k][n];
      return `${n}=${JSON.stringify(canon(fv.v))}@${fv.t}${fv.d};`;
    }).join('') + '}').join('');
}

function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort(ordinal).map(k => [k, canon(v[k])]));
  return v;
}

export function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

/** Hybrid clock: wall-clock ms, never behind anything seen, never repeating. Same rule as SyncClock.cs. */
export class SyncClock {
  constructor(device, now = () => Date.now()) { this.device = device; this.now = now; this.last = 0; }
  next() { this.last = Math.max(this.now(), this.last + 1); return { t: this.last, d: this.device }; }
  observe(t) { this.last = Math.max(this.last, t || 0); }
}
