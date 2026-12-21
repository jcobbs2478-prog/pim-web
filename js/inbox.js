// The Inbox's two buttons on the phone and iPad, ported from PIM's InboxPlan.cs (2026-12-21). Pure logic: no DOM, no network.
//   Bring in new tasks: Apple Reminders from the file the Mac saves into PIM's OneDrive folder (apple-reminders.json).
//     (Obsidian and Outlook lists are brought in by PIM on the PC; a phone cannot read them.)
//   File reviewed tasks: each Inbox task goes to the list chosen on its row, or PIM's suggestion.
// The id a brought-in task gets is the PC's: SHA-1 of "pim-import:" + key, first 16 hex digits, so a PC and a phone never add one twice.

/** Items made before this are already in PIM (the pooling pass of 2026-12-20 evening copied them). */
export const CUTOFF = new Date(2026, 11, 20, 20, 0, 0);
export const THRESHOLD = 0.7;

export async function idFor(key) {
  const bytes = new TextEncoder().encode('pim-import:' + key);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  return [...hash].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

/** Letters and digits only, lower case, single spaces. */
export function norm(s) {
  return (s.match(/[\p{L}\p{Nd}]+/gu) || []).join(' ').toLowerCase();
}

const parseLocal = s => { if (!s) return null; const d = new Date(s); return isNaN(d) ? null : d; };

/** The Mac's file -> [{key, title, notes, start, allDay, priority, created}], plus when the Mac wrote it. */
export function readApple(json) {
  const root = typeof json === 'string' ? JSON.parse(json) : json;
  const items = [];
  for (const r of root.reminders || []) {
    const id = r.id || '', title = (r.title || '').trim();
    if (!id || !title) continue;
    let start = null, allDay = true;
    // "allDayDue" is not an all-day flag (it holds the date for timed reminders too), so "due" decides: 00:00 = all day.
    const due = parseLocal(r.due);
    if (due) { allDay = due.getHours() === 0 && due.getMinutes() === 0 && due.getSeconds() === 0; start = allDay ? new Date(due.getFullYear(), due.getMonth(), due.getDate()) : due; }
    else { const ad = parseLocal(r.allDayDue); if (ad) start = new Date(ad.getFullYear(), ad.getMonth(), ad.getDate()); }
    const p = r.priority | 0;
    const priority = p >= 1 && p <= 4 ? 5 : p === 5 ? 3 : p >= 6 && p <= 9 ? 1 : 0;
    const notes = (r.notes || '').trim();
    items.push({ key: 'apple:' + id, title, start, allDay, priority, created: parseLocal(r.created),
      notes: (notes ? notes + '\n\n' : '') + `Brought in from Apple Reminders, list "${r.list || ''}".` });
  }
  return { items, written: parseLocal(root.written), device: root.device || 'Mac' };
}

/**
 * What to add. `known` = every task id this device knows, deleted-for-good ones included (their tombstones).
 * `ledger` = { seen: {id: date} }, changed in place.
 */
export async function planApple(found, data, known, ledger, now = new Date()) {
  const counts = { added: 0, known: 0, old: 0, sameTitle: 0 };
  const open = data.tasks.filter(t => !t.Deleted && !t.Completed);
  const titles = new Set(open.flatMap(t => [t.Title, ...(t.Items || []).filter(i => !i.Done).map(i => i.Title)]).map(norm).filter(Boolean));
  const seenKeys = new Set(), tasks = [];
  const today = now.toISOString().slice(0, 10);
  const D = await import('./dates.js');
  for (const f of found) {
    if (!f.title.trim() || seenKeys.has(f.key)) continue;
    seenKeys.add(f.key);
    const id = await idFor(f.key);
    if (ledger.seen[id] || known.has(id)) { counts.known++; continue; }
    if (!f.created || f.created < CUTOFF) { ledger.seen[id] = today; counts.old++; continue; }
    if (titles.has(norm(f.title))) { ledger.seen[id] = today; counts.sameTitle++; continue; }
    const stamp = D.format(now);
    tasks.push({
      Id: id, ListId: 'inbox', SectionId: null, Title: f.title, Notes: f.notes, Priority: f.priority, Completed: false, CompletedTime: null,
      StartDate: f.start ? D.format(f.start) : null, DueDate: null, IsAllDay: !f.start || f.allDay, Repeat: null,
      ReminderMinutes: f.start && !f.allDay ? 0 : null, Tags: [], Items: [], SortOrder: 0, Created: stamp, Modified: stamp, Deleted: false, FileTo: null,
    });
    ledger.seen[id] = today;
    counts.added++;
  }
  return { tasks, counts };
}

// ---- suggesting a list (naive Bayes on the words of the tasks already filed) ----------------------------

const STOP = new Set(('the and for with from that this into your you are was has have not but all can get how what when will who why its our out about after before then than ' +
  'brought list note obsidian apple reminders outlook microsoft todo https http www com open vault file new dos items copied may already done').split(' '));

function words(s) { return (s.toLowerCase().match(/\p{L}[\p{L}\p{N}']+/gu) || []).filter(w => w.length >= 3 && !STOP.has(w)); }

export function tokens(t) {
  const out = [];
  for (const w of words(t.Title || '')) out.push(w, w);                  // the title counts double
  for (const tag of t.Tags || []) out.push('#' + tag.toLowerCase());
  const notes = (t.Notes || '').replace(/!\[image\]\([^)]*\)/g, ' ');
  out.push(...words(notes.length > 300 ? notes.slice(0, 300) : notes));
  return out;
}

export class Suggester {
  constructor(data, leaveOut = null) {
    this.words = new Map(); this.totals = new Map(); this.docs = new Map(); this.vocab = new Set(); this.docCount = 0;
    const lists = new Set(data.lists.filter(l => !l.IsInbox).map(l => l.Id));
    for (const t of data.tasks) {
      if (t.Deleted || !lists.has(t.ListId) || t.Id === leaveOut) continue;
      this.docCount++;
      this.docs.set(t.ListId, (this.docs.get(t.ListId) || 0) + 1);
      if (!this.words.has(t.ListId)) this.words.set(t.ListId, new Map());
      const wc = this.words.get(t.ListId);
      for (const w of tokens(t)) { wc.set(w, (wc.get(w) || 0) + 1); this.totals.set(t.ListId, (this.totals.get(t.ListId) || 0) + 1); this.vocab.add(w); }
    }
  }
  /** The most likely list and its probability, however low; null with nothing to go on. */
  raw(t) {
    const toks = tokens(t).filter(w => this.vocab.has(w));
    if (!toks.length || !this.docs.size) return null;
    let best = null, bestScore = -Infinity;
    const scores = [];
    for (const [list, n] of this.docs) {
      let s = Math.log((n + 1) / (this.docCount + this.docs.size));
      const wc = this.words.get(list), denom = (this.totals.get(list) || 0) + this.vocab.size;
      for (const w of toks) s += Math.log(((wc.get(w) || 0) + 1) / denom);
      scores.push(s);
      if (s > bestScore) { bestScore = s; best = list; }
    }
    const sum = scores.reduce((a, s) => a + Math.exp(s - bestScore), 0);
    return { listId: best, p: 1 / sum };
  }
  suggest(t) { const r = this.raw(t); return r && r.p >= THRESHOLD ? r : null; }
}

/** What "File reviewed tasks" would do: [{task, list, chosen}]. FileTo: a list id = chosen; 'inbox' = keep; empty = use the suggestion. */
export function filingPlan(data, suggester) {
  const lists = new Map(data.lists.filter(l => !l.IsInbox).map(l => [l.Id, l]));
  const out = [];
  for (const t of data.tasks.filter(t => t.ListId === 'inbox' && !t.Deleted && !t.Completed).sort((a, b) => (a.SortOrder || 0) - (b.SortOrder || 0))) {
    if (t.FileTo === 'inbox') continue;
    if (t.FileTo && lists.has(t.FileTo)) out.push({ task: t, list: lists.get(t.FileTo), chosen: true });
    else { const s = suggester.suggest(t); if (s && lists.has(s.listId)) out.push({ task: t, list: lists.get(s.listId), chosen: false }); }
  }
  return out;
}
