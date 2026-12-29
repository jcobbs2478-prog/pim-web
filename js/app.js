// PIM for iPhone and iPad: the screens. All text from your data is inserted with textContent, never as HTML.
import { Store } from './store.js';
import * as A from './auth.js';
import * as D from './dates.js';
import * as H from './habits.js';
import * as I from './inbox.js';
import * as G from './graph.js';
import * as R from './reminders.js';
import * as S from './sortable.js';

const demo = new URLSearchParams(location.search).has('demo');
const store = new Store({ demo });
if (demo) { loadDemo(store); window.__pimStore = store; }   // demo only: lets the UI test read the data

const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v;      // CSSOM, which the page's Content-Security-Policy allows
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
  return e;
}

const PRIORITY = { 5: ['High', 'p-high'], 3: ['Medium', 'p-med'], 1: ['Low', 'p-low'], 0: ['None', 'p-none'] };
const VIEWS = { today: 'Today', next7: 'Next 7 Days', month: 'Month', habits: 'Habits', inbox: 'Inbox', all: 'All', completed: 'Completed', trash: 'Trash' };
let view = localStorage.getItem('pim.view') || 'today';
let selected = null;           // task id open in the details pane / sheet
let quickDate = null;          // 'today' | 'tomorrow' | 'none' chip for Quick add
let monthAnchor = D.startOfDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1));   // first day of the month shown
let monthDay = D.today();      // the day picked in the Month view

// ---- filtering ---------------------------------------------------------------------------------------
function viewTitle() {
  if (view.startsWith('list:')) return store.list(view.slice(5))?.Name ?? 'List';
  return VIEWS[view] ?? 'Today';
}
function sortTasks(a, b) {
  const da = D.parse(a.StartDate), db = D.parse(b.StartDate);
  if (da && db && +D.startOfDay(da) !== +D.startOfDay(db)) return da - db;
  if (!!da !== !!db) return da ? -1 : 1;
  return (b.Priority - a.Priority) || ((a.SortOrder || 0) - (b.SortOrder || 0));
}
/** Sections to show: [{title, tasks}] */
function sections() {
  const t0 = D.today(), t1 = D.addDays(t0, 1);
  if (view === 'today') {
    const open = store.open.filter(t => D.isOverdue(t) || D.overlaps(t, t0, t1));
    return [{ title: 'Overdue', tasks: open.filter(D.isOverdue).sort(sortTasks) },
            { title: 'Today', tasks: open.filter(t => !D.isOverdue(t)).sort(sortTasks) }];
  }
  if (view === 'next7') {
    const out = [{ title: 'Overdue', tasks: store.open.filter(D.isOverdue).sort(sortTasks) }];
    for (let i = 0; i < 7; i++) {
      const a = D.addDays(t0, i), b = D.addDays(t0, i + 1);
      const tasks = store.open.filter(t => !D.isOverdue(t) && D.overlaps(t, a, b)).sort(sortTasks);
      out.push({ title: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : a.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }), tasks });
    }
    return out;
  }
  if (view === 'completed') return [{ title: '', tasks: store.live.filter(t => t.Completed).sort((a, b) => (b.CompletedTime || '').localeCompare(a.CompletedTime || '')) }];
  if (view === 'trash') return [{ title: '', tasks: store.data.tasks.filter(t => t.Deleted) }];
  const listId = view === 'inbox' ? store.inbox.Id : view.startsWith('list:') ? view.slice(5) : null;
  // A list shows its own order, as on the PC (drag the grip to change it); "All" sorts by date.
  const tasks = store.open.filter(t => listId === null || t.ListId === listId)
    .sort(listId === null ? sortTasks : (a, b) => (a.SortOrder || 0) - (b.SortOrder || 0));
  return [{ title: '', tasks }];
}
function counts() {
  const t0 = D.today(), t1 = D.addDays(t0, 1), t7 = D.addDays(t0, 7);
  return {
    today: store.open.filter(t => D.isOverdue(t) || D.overlaps(t, t0, t1)).length,
    next7: store.open.filter(t => D.isOverdue(t) || D.overlaps(t, t0, t7)).length,
    inbox: store.open.filter(t => t.ListId === store.inbox.Id).length,
    all: store.open.length,
    habits: store.habits.filter(h => H.isDue(store.data, h, t0)).length,
  };
}

// ---- rendering ---------------------------------------------------------------------------------------
let renderLater = false;
function render() {
  if (S.dragging) { renderLater = true; return; }   // never redraw under a finger that is dragging
  document.title = `PIM - ${viewTitle()}`;
  renderNav();
  renderMain();
  renderDetail();
}

function navItem(key, label, count, color, showZero = false) {
  const isList = key.startsWith('list:');
  return el('button', { class: 'nav-item' + (view === key ? ' on' : ''), 'data-list': isList ? key.slice(5) : null, onclick: () => go(key) },
    isList ? el('span', { class: 'grip', 'aria-label': 'Drag to move', text: '⋮⋮' }) : null,
    color ? el('span', { class: 'dot', style: `background:${color}` }) : null,
    el('span', { class: 'nav-label', text: label }), count || (showZero && count === 0) ? el('span', { class: 'count', text: String(count) }) : null);
}

function renderNav() {
  const c = counts();
  const side = $('#sidebar');
  side.replaceChildren(
    el('div', { class: 'brand' }, el('img', { src: 'icons/icon-192.png?v=cards', alt: '' }), el('span', { text: 'PIM' })),
    navItem('today', 'Today', c.today), navItem('next7', 'Next 7 Days', c.next7), navItem('month', 'Month'), navItem('habits', 'Habits', c.habits), navItem('inbox', 'Inbox', c.inbox), navItem('all', 'All', c.all),
    el('div', { class: 'nav-head', text: 'Lists' }),
    ...store.lists.filter(l => !l.IsInbox).map(l => navItem('list:' + l.Id, l.Name, store.open.filter(t => t.ListId === l.Id).length, l.Color)),
    el('div', { class: 'nav-head' }), navItem('completed', 'Completed', store.live.filter(t => t.Completed).length, null, true), navItem('trash', 'Trash', store.data.tasks.filter(t => t.Deleted).length, null, true),
    el('button', { class: 'skin-open', onclick: openSkinSheet }, el('span', { text: '🎨' }), el('span', { class: 'nav-label', text: 'Skin: ' + window.PIMSkins.current.name })));
  const tabs = $('#tabs');
  const tab = (key, label, icon) => el('button', { class: 'tab' + ((view === key || (key === 'lists' && !['today', 'next7', 'month', 'habits', 'inbox'].includes(view))) ? ' on' : ''), onclick: () => key === 'lists' ? openListsSheet() : go(key) },
    el('span', { class: 'tab-icon', text: icon }), el('span', { text: label }));
  tabs.replaceChildren(tab('today', 'Today', '☀'), tab('next7', 'Next 7', '📅'), tab('month', 'Month', '🗓'), tab('habits', 'Habits', '◎'), tab('inbox', 'Inbox', '📥'), tab('lists', 'Lists', '☰'));
}

function renderMain() {
  $('#view-title').textContent = viewTitle();
  const showAdd = !['completed', 'trash', 'habits', 'month'].includes(view);
  $('#quick').hidden = !showAdd;
  if (quickDate === null) quickDate = view === 'today' || view === 'next7' ? 'today' : 'none';
  for (const b of document.querySelectorAll('#quick .chip')) b.classList.toggle('on', b.dataset.date === quickDate);
  const body = $('#list');
  if (view === 'habits') { body.replaceChildren(...habitsScreen()); return; }
  if (view === 'month') { body.replaceChildren(...monthScreen()); return; }
  const secs = sections().filter(s => s.tasks.length || (!s.title && true));
  const nodes = [];
  if (view === 'inbox') nodes.push(inboxBar());
  if (view === 'today') {
    const t0 = D.today();
    const hs = store.habits.filter(h => H.isDue(store.data, h, t0) || H.value(store.data, h, t0) > 0)
      .sort((a, b) => H.achieved(store.data, a, t0) - H.achieved(store.data, b, t0));
    if (hs.length) {
      nodes.push(el('div', { class: 'sec', text: `Habits  ${hs.filter(h => H.achieved(store.data, h, t0)).length}/${hs.length}` }));
      for (const h of hs) nodes.push(habitRow(h, false));
    }
  }
  for (const s of secs) {
    if (s.title && s.tasks.length) nodes.push(el('div', { class: 'sec', text: `${s.title}  ${s.tasks.length}` }));
    for (const t of s.tasks) nodes.push(row(t));
  }
  if (!nodes.length) nodes.push(el('div', { class: 'empty', text: store.data.tasks.length ? 'Nothing here.' : (store.status.state === 'signin' ? 'Sign in to load your tasks.' : 'Loading your tasks...') }));
  body.replaceChildren(...nodes);
}

function row(t) {
  const list = store.list(t.ListId);
  const done = t.Completed;
  const meta = [D.label(t), t.ReminderMinutes != null && t.StartDate ? '🔔' : '', t.Repeat ? '↻' : '', t.Items?.length ? `${t.Items.filter(i => i.Done).length}/${t.Items.length}` : '', view.startsWith('list:') ? '' : list?.Name ?? '']
    .filter(Boolean).join('  ·  ');
  const manual = !done && (view === 'inbox' || view.startsWith('list:'));
  return el('div', { class: 'row' + (selected === t.Id ? ' sel' : '') + (done ? ' done' : ''), 'data-id': manual ? t.Id : null, onclick: () => select(t.Id) },
    manual ? el('span', { class: 'grip', 'aria-label': 'Drag to move', text: '⋮⋮' }) : null,
    el('button', { class: `check ${PRIORITY[t.Priority]?.[1] ?? 'p-none'}` + (done ? ' on' : ''), 'aria-label': done ? 'Mark not done' : 'Mark done',
      onclick: e => { e.stopPropagation(); if (t.Deleted) return; store.setCompleted(t, !t.Completed); } }, done ? '✓' : ''),
    el('div', { class: 'row-text' }, el('div', { class: 'row-title', text: t.Title || '(untitled)' }),
      meta ? el('div', { class: 'row-meta' + (D.isOverdue(t) ? ' late' : ''), text: meta }) : null),
    view === 'inbox' && !done ? fileChip(t) : (list?.Color ? el('span', { class: 'list-dot', style: `background:${list.Color}` }) : null));
}

// ---- Inbox: bring in new tasks, file reviewed tasks ----------------------------------------------------
let inboxNote = '', importing = false, suggester = null;
const LEDGER = 'pim.import';
const loadLedger = () => { try { return JSON.parse(localStorage.getItem(LEDGER) || '{"seen":{}}'); } catch { return { seen: {} }; } };

function inboxBar() {
  suggester = new I.Suggester(store.data);
  const plan = I.filingPlan(store.data, suggester);
  return el('div', { class: 'inbox-bar' },
    el('div', { class: 'chips' },
      el('button', { class: 'chip', text: importing ? 'Bringing in...' : 'Bring in new tasks', disabled: importing || demo, onclick: bringIn }),
      el('button', { class: 'chip' + (plan.length ? ' on' : ''), text: plan.length ? `File ${plan.length} reviewed` : 'File reviewed tasks', onclick: fileInbox })),
    el('div', { class: 'hint', text: inboxNote || 'Bring in new tasks adds reminders from your Mac\'s Apple Reminders (Obsidian and Outlook lists come in through PIM on your PC). Check where each task goes on the right of its row, then File.' }));
}

async function bringIn() {
  if (importing) return;
  importing = true; inboxNote = 'Looking in Apple Reminders (via your Mac)...'; renderMain();
  try {
    const text = await G.appFile('apple-reminders.json');
    if (text === null) inboxNote = 'No list from the Mac yet. The Mac saves it every 15 minutes while it is awake.';
    else {
      const { items, written } = I.readApple(text);
      const ledger = loadLedger();
      const { tasks, counts } = await I.planApple(items, store.data, store.knownTaskIds, ledger);
      store.addImported(tasks);
      localStorage.setItem(LEDGER, JSON.stringify(ledger));
      const age = written ? ` (the Mac's list is from ${written.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })})` : '';
      inboxNote = (tasks.length ? `Brought in ${tasks.length} new task${tasks.length === 1 ? '' : 's'}` : 'Nothing new to bring in') + age
        + (counts.sameTitle ? `; ${counts.sameTitle} already in PIM under the same name` : '') + '.';
    }
  } catch (e) {
    inboxNote = e instanceof G.SignInNeeded ? 'Sign in first (the bar at the top).' : 'Could not bring in new tasks: ' + e.message;
  } finally { importing = false; renderMain(); }
}

function fileInbox() {
  const plan = I.filingPlan(store.data, suggester || new I.Suggester(store.data));
  if (!plan.length) { inboxNote = 'Nothing to file yet. Tap the list name on the right of a task to choose where it goes.'; renderMain(); return; }
  const by = new Map();
  for (const p of plan) by.set(p.list.Name, (by.get(p.list.Name) || 0) + 1);
  const guessed = plan.filter(p => !p.chosen).length;
  sheetCard(`File ${plan.length} task${plan.length === 1 ? '' : 's'}?`,
    ...[...by].map(([name, n]) => el('div', { class: 'sheet-item', text: `${name}: ${n}` })),
    guessed ? el('div', { class: 'hint', text: `${guessed} of these use PIM's suggestion. Tasks with no list stay in the Inbox.` }) : null,
    el('div', { class: 'chips' },
      el('button', { class: 'chip on', text: 'File them', onclick: () => { $('#sheet').hidden = true; store.fileTasks(plan); inboxNote = `Filed ${plan.length}: ` + [...by].map(([n, c]) => `${n} ${c}`).join(', ') + '.'; render(); } }),
      el('button', { class: 'chip', text: 'Cancel', onclick: () => ($('#sheet').hidden = true) })));
}

/** The "goes to" label on an Inbox row: the list chosen, or PIM's suggestion (grey, with a ?), or "Choose list". */
function fileChip(t) {
  const chosen = t.FileTo && t.FileTo !== 'inbox' ? store.list(t.FileTo) : null, keep = t.FileTo === 'inbox';
  const sg = !chosen && !keep && suggester ? suggester.suggest(t) : null;
  const target = chosen || (sg ? store.list(sg.listId) : null);
  const label = keep ? 'Stays in Inbox' : target ? `→ ${target.Name}${chosen ? '' : '?'}` : 'Choose list';
  return el('button', { class: 'file-chip' + (chosen ? ' chosen' : target ? ' guess' : ''), text: label, 'aria-label': `Where this task goes: ${label}`,
    onclick: e => { e.stopPropagation(); chooseList(t, target); } });
}

function chooseList(t, current) {
  const pick = v => { $('#sheet').hidden = true; store.update(t, { FileTo: v }); };
  sheetCard('Move to',
    ...store.lists.filter(l => !l.IsInbox).map(l => el('button', { class: 'sheet-item', onclick: () => pick(l.Id) },
      el('span', { class: 'dot', style: `background:${l.Color}` }), el('span', { class: 'nav-label', text: l.Name + (current === l ? '  ✓' : '') }))),
    el('button', { class: 'sheet-item', onclick: () => pick('inbox') }, el('span', { class: 'nav-label', text: 'Keep in Inbox' })),
    t.FileTo ? el('button', { class: 'sheet-item', onclick: () => pick(null) }, el('span', { class: 'nav-label', text: "Use PIM's suggestion" })) : null);
}

// ---- month -------------------------------------------------------------------------------------------
/** A month grid with a dot per task (in its list's colour); tap a day to list its tasks underneath. */
function monthScreen() {
  const t0 = D.today(), y = monthAnchor.getFullYear(), m = monthAnchor.getMonth();
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  const prev = new Date(y, m - 1, 1), next = new Date(y, m + 1, 1);
  const go2 = d => { monthAnchor = d; renderMain(); };
  const dayTasks = day => store.live.filter(t => D.overlaps(t, day, D.addDays(day, 1))).sort(sortTasks);
  const cells = [...'SMTWTFS'].map(x => el('span', { class: 'cal-h', text: x }));
  for (let i = 0; i < first.getDay(); i++) cells.push(el('span'));
  for (let n = 1; n <= days; n++) {
    const day = new Date(y, m, n), ts = dayTasks(day), open = ts.filter(t => !t.Completed);
    const dots = open.slice(0, 3).map(t => el('i', { style: `background:${store.list(t.ListId)?.Color || 'var(--gray)'}` }));
    cells.push(el('button', { class: 'mday' + (+day === +t0 ? ' today' : '') + (+day === +monthDay ? ' sel' : '') + (ts.length && !open.length ? ' alldone' : ''),
      'aria-label': day.toDateString() + (open.length ? `, ${open.length} task${open.length === 1 ? '' : 's'}` : ''),
      onclick: () => { monthDay = day; renderMain(); } },
      el('b', { text: String(n) }), el('span', { class: 'mdots' }, ...dots, open.length > 3 ? el('em', { text: '+' }) : null)));
  }
  const picked = dayTasks(monthDay);
  const nodes = [
    el('div', { class: 'cal-nav' }, el('button', { class: 'link', text: '‹', 'aria-label': 'Previous month', onclick: () => go2(prev) }),
      el('span', { text: monthAnchor.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
      el('button', { class: 'link', text: '›', 'aria-label': 'Next month', onclick: () => go2(next) })),
    el('div', { class: 'chips center' }, el('button', { class: 'chip', text: 'Today', onclick: () => { monthDay = t0; go2(new Date(t0.getFullYear(), t0.getMonth(), 1)); } })),
    el('div', { class: 'mcal' }, ...cells),
    el('div', { class: 'sec', text: `${monthDay.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}${picked.length ? '  ·  ' + picked.length : ''}` }),
    ...picked.map(row)];
  if (!picked.length) nodes.push(el('div', { class: 'empty', text: 'Nothing on this day.' }));
  return nodes;
}

// ---- habits ------------------------------------------------------------------------------------------
function habitsScreen() {
  const habits = store.habits;
  if (!habits.length) return [el('div', { class: 'empty', text: store.data.tasks.length ? 'No habits yet. Create them in PIM on your PC; they appear here to check in.' : 'Loading...' })];
  const nodes = [];
  for (const sec of H.sectionOrder(habits)) {
    const hs = habits.filter(h => (h.Section || 'Others') === sec);
    if (!hs.length) continue;
    nodes.push(el('div', { class: 'sec', text: sec }));
    for (const h of hs) nodes.push(habitRow(h, true));
  }
  nodes.push(el('div', { class: 'hint center', text: 'Tap the circle to check in. Tap a habit for its month. Habits are created and edited in PIM on your PC.' }));
  return nodes;
}

/** The check circle: filled when done, a partial ring for an amount under way. */
function habitCircle(h, day, size = 30, after = null) {
  const v = H.value(store.data, h, day), done = H.achievedValue(h, v), frac = Math.min(1, v / Math.max(h.Goal || 1, 1e-9));
  const style = `--hc:${h.Color || '#5b5bd6'};--p:${Math.round(frac * 360)}deg;width:${size}px;height:${size}px`;
  return el('button', { class: 'hcheck' + (done ? ' on' : frac > 0 ? ' part' : H.isScheduled(h, day) ? '' : ' off'), style, 'aria-label': done ? `${h.Name}: done, tap to undo` : `Check in ${h.Name}`,
    onclick: e => { e.stopPropagation(); if (!habitTap(h, day)) after?.(); } }, done ? '✓' : '');
}

function habitRow(h, withWeek) {
  const t0 = D.today();
  const run = H.streak(store.data, h, t0);
  const meta = [H.describe(h), H.isAmount(h) ? H.progress(store.data, h, t0) : '', run ? `${run}-day streak` : ''].filter(Boolean).join('  ·  ');
  const week = withWeek ? el('div', { class: 'hweek' }, ...[6, 5, 4, 3, 2, 1].map(i => {
    const day = D.addDays(t0, -i), v = H.value(store.data, h, day), done = H.achievedValue(h, v);
    return el('span', { class: 'hday' + (done ? ' on' : v > 0 ? ' part' : H.isScheduled(h, day) ? '' : ' off'), style: `--hc:${h.Color}`, title: day.toDateString() });
  })) : null;
  const done = H.achieved(store.data, h, t0);
  return el('div', { class: 'row hrow' + (done && !withWeek ? ' done' : ''), onclick: () => openHabitSheet(h) },
    habitCircle(h, t0),
    el('div', { class: 'row-text' }, el('div', { class: 'row-title', text: h.Name }), el('div', { class: 'row-meta', text: meta })),
    week);
}

/** Check in. Returns true if it opened a sheet of its own (an amount to type, or a note to write). */
function habitTap(h, day) {
  const d = store.data;
  if (!H.achieved(d, h, day) && h.CheckMode === 'manual') { amountSheet(h, day); return true; }
  if (store.tapHabit(h, day) && h.AskLog) { noteSheet(h, day); return true; }
  return false;
}

function sheetCard(title, ...kids) {
  const sheet = $('#sheet');
  sheet.replaceChildren(el('div', { class: 'sheet-card' },
    el('div', { class: 'sheet-head' }, el('span', { text: title }), el('button', { class: 'link', text: 'Close', onclick: () => (sheet.hidden = true) })), ...kids));
  sheet.hidden = false;
  sheet.onclick = e => { if (e.target === sheet) sheet.hidden = true; };
  return sheet;
}

/** "Ask how much" habits: type or tap an amount to add. */
function amountSheet(h, day) {
  const d = store.data, now = H.value(d, h, day), left = Math.max(1, (h.Goal || 1) - now);
  const input = el('input', { class: 'amount', type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: H.amount(left) });
  const add = v => { if (!(v > 0)) return; $('#sheet').hidden = true; if (store.tapHabit(h, day, v) && h.AskLog) noteSheet(h, day); };
  sheetCard(h.Name,
    el('div', { class: 'hint', text: `Add how many ${(h.Unit || '').toLowerCase()}? ${now > 0 ? `So far ${H.progress(d, h, day)}.` : `Goal ${H.amount(h.Goal)}.`}` }),
    el('div', { class: 'field' }, input, el('button', { class: 'chip on', text: 'Add', onclick: () => add(parseFloat(input.value)) })),
    el('div', { class: 'chips' }, ...[...new Set([1, 5, 10, left])].sort((a, b) => a - b).map(v => el('button', { class: 'chip', text: `+${H.amount(v)}`, onclick: () => add(v) }))));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(parseFloat(input.value)); });
}

function noteSheet(h, day) {
  const c = H.checkIn(store.data, h, day);
  const box = el('textarea', { class: 'd-notes', rows: 3, placeholder: 'How did it go? (saved in the habit log)' });
  box.value = c?.Note || '';
  sheetCard(h.Name, box,
    el('div', { class: 'chips' }, el('button', { class: 'chip on', text: 'Save note', onclick: () => { $('#sheet').hidden = true; store.setHabitDay(h, day, H.value(store.data, h, day), box.value.trim()); } }),
      el('button', { class: 'chip', text: 'Skip', onclick: () => ($('#sheet').hidden = true) })));
}

/** A habit's month: tap any past day to check in or undo it. */
function openHabitSheet(h, month = D.startOfDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1))) {
  const t0 = D.today(), d = store.data;
  const first = new Date(month.getFullYear(), month.getMonth(), 1), days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...'SMTWTFS'].map(x => el('span', { class: 'cal-h', text: x }));
  for (let i = 0; i < first.getDay(); i++) cells.push(el('span'));
  let doneCount = 0;
  for (let n = 1; n <= days; n++) {
    const day = new Date(month.getFullYear(), month.getMonth(), n);
    if (H.achieved(d, h, day)) doneCount++;
    const future = day > t0;
    const c = future ? el('span', { class: 'cal-d future', text: String(n) }) : habitCircle(h, day, 34, () => openHabitSheet(h, month));
    if (!future) c.textContent = String(n);
    cells.push(c);
  }
  const notes = d.checkIns.filter(c => c.HabitId === h.Id && c.Note && D.parse(c.Date).getMonth() === month.getMonth() && D.parse(c.Date).getFullYear() === month.getFullYear())
    .sort((a, b) => b.Date.localeCompare(a.Date));
  const prev = new Date(month.getFullYear(), month.getMonth() - 1, 1), next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  sheetCard(h.Name,
    el('div', { class: 'hint', text: `${H.describe(h)}${H.isAmount(h) ? `  ·  ${H.amount(h.Goal)} ${h.Unit} a day` : ''}  ·  ${doneCount} day${doneCount === 1 ? '' : 's'} done in ${month.toLocaleDateString([], { month: 'long' })}` }),
    el('div', { class: 'cal-nav' }, el('button', { class: 'link', text: '‹', onclick: e => { e.stopPropagation(); openHabitSheet(h, prev); } }),
      el('span', { text: month.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
      el('button', { class: 'link', text: '›', disabled: next > t0, onclick: e => { e.stopPropagation(); openHabitSheet(h, next); } })),
    el('div', { class: 'cal' }, ...cells),
    notes.length ? el('div', { class: 'f-label block', text: 'Habit log' }) : null,
    ...notes.map(c => el('div', { class: 'logrow' }, el('div', { class: 'hint', text: D.parse(c.Date).toDateString() }), el('div', { text: c.Note }))));
}

function renderDetail() {
  const pane = $('#detail');
  const t = selected && store.task(selected);
  document.body.classList.toggle('has-detail', !!t);
  if (!t) { pane.replaceChildren(); return; }
  const start = D.parse(t.StartDate);
  const titleBox = el('textarea', { class: 'd-title', rows: 1, text: t.Title });
  titleBox.value = t.Title;
  titleBox.addEventListener('change', () => store.update(t, { Title: titleBox.value.trim() || t.Title }));
  const notes = el('textarea', { class: 'd-notes', rows: 6, placeholder: 'Notes' });
  notes.value = t.Notes || '';
  notes.addEventListener('change', () => store.update(t, { Notes: notes.value }));
  const dateIn = el('input', { type: 'date', value: D.dateInputValue(start) });
  const timeIn = el('input', { type: 'time', value: t.IsAllDay ? '' : D.timeInputValue(start) });
  const applyDate = () => {
    if (!dateIn.value) { store.update(t, { StartDate: null, DueDate: null, IsAllDay: true }); return; }
    const [y, m, d] = dateIn.value.split('-').map(Number);
    const [hh, mm] = timeIn.value ? timeIn.value.split(':').map(Number) : [0, 0];
    const s = new Date(y, m - 1, d, hh, mm);
    // A clock time means "tell me then": like quick add on the PC, it gets a reminder at the start time unless one is set.
    const extra = timeIn.value && t.IsAllDay && t.ReminderMinutes == null ? { ReminderMinutes: 0 } : {};
    store.update(t, { StartDate: D.format(s), DueDate: null, IsAllDay: !timeIn.value, ...extra });
  };
  dateIn.addEventListener('change', applyDate);
  timeIn.addEventListener('change', applyDate);
  const quick = (label, days) => el('button', { class: 'chip', text: label, onclick: () => { const s = D.addDays(D.today(), days); store.update(t, { StartDate: D.format(s), DueDate: null, IsAllDay: true }); } });
  // Same choices as the PC's details pane. The alert reaches the iPhone through the "PIM Reminders" calendar.
  const REMINDERS = [['No reminder', null], ['At the start time', 0], ['5 minutes before', 5], ['15 minutes before', 15], ['30 minutes before', 30], ['1 hour before', 60], ['1 day before', 1440]];
  if (t.ReminderMinutes != null && !REMINDERS.some(r => r[1] === t.ReminderMinutes)) REMINDERS.push([`${t.ReminderMinutes} minutes before`, t.ReminderMinutes]);
  const remSel = el('select', { disabled: !t.StartDate, onchange: e => store.update(t, { ReminderMinutes: e.target.value === '' ? null : Number(e.target.value) }) },
    ...REMINDERS.map(([label, m]) => el('option', { value: m == null ? '' : String(m), selected: (t.ReminderMinutes ?? null) === m, text: label })));
  const remAt = t.StartDate && t.ReminderMinutes != null
    ? new Date((t.IsAllDay ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), 9) : start).getTime() - t.ReminderMinutes * 60000) : null;
  const remHint = !t.StartDate ? 'Give the task a date first.'
    : remAt ? `Rings on your iPhone ${remAt.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${t.IsAllDay ? ' (all-day tasks: 9:00 AM)' : ''}, and in PIM on the PC.`
    : t.IsAllDay ? 'All-day tasks remind at 9:00 AM.' : '';
  const listSel = el('select', { onchange: e => store.update(t, { ListId: e.target.value, SectionId: null }) },
    ...store.lists.map(l => el('option', { value: l.Id, selected: l.Id === t.ListId, text: l.Name })));
  // The number box: type a new position (e.g. 2 at item 120) and the item moves there.
  const moveTo = (i, box) => {
    const n = parseInt(box.value, 10);
    if (!(n > 0) || n - 1 === i) { box.value = String(i + 1); return; }
    store.update(t, { Items: S.moved(t.Items, i, Math.min(n, t.Items.length) - 1) });
  };
  const items = (t.Items || []).map((it, i) => el('label', { class: 'item' + (it.Done ? ' done' : ''), 'data-i': String(i), for: `ci-${i}` },
    el('span', { class: 'grip', 'aria-label': 'Drag to move', text: '⋮⋮' }),
    el('input', { class: 'pos', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', enterkeyhint: 'done', maxlength: '4', value: String(i + 1),
      'aria-label': `Position ${i + 1}. Type a number to move this item there.`,
      onfocus: e => e.target.select(), onclick: e => e.stopPropagation(),
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
      onchange: e => moveTo(i, e.target) }),
    el('input', { type: 'checkbox', id: `ci-${i}`, checked: it.Done, onchange: e => { const copy = t.Items.map((x, j) => j === i ? { ...x, Done: e.target.checked } : x); store.update(t, { Items: copy }); } }),
    el('span', { text: it.Title }),
    el('button', { class: 'item-edit', type: 'button', text: '✎', 'aria-label': `Edit ${it.Title}: rename or delete`,
      onclick: e => { e.preventDefault(); e.stopPropagation(); editItemSheet(t, i); } })));
  const addItem = el('input', { class: 'add-item', placeholder: '+ Add checklist item', enterkeyhint: 'done' });
  addItem.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !addItem.value.trim()) return;
    insertItem(t, addItem.value.trim(), t.Items.length);
  });
  // The same thing near the top, so a long list (152 groceries) needs no scrolling: type the item, optionally the number
  // of the item it goes after, and tap Add. Blank = at the end. 0 = at the very top. Stays ready for the next one.
  const topText = el('input', { class: 'add-item add-top-input', placeholder: '+ Add item', enterkeyhint: 'done', autocomplete: 'off', 'aria-label': 'New checklist item' });
  const topAfter = el('input', { class: 'pos add-after', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', enterkeyhint: 'done', maxlength: '4', placeholder: 'end', value: addAfter,
    'aria-label': 'Put the new item after item number (blank: at the end, 0: at the very top)', onfocus: e => e.target.select(),
    oninput: e => { addAfter = e.target.value.replace(/\D/g, ''); } });
  const topAdd = () => {
    const title = topText.value.trim();
    if (!title) { topText.focus(); return; }
    const n = topAfter.value.trim() === '' ? t.Items.length : Math.min(parseInt(topAfter.value, 10), t.Items.length);
    const at = Math.min(Math.max(n, 0), t.Items.length);
    addAfter = topAfter.value.trim() === '' ? '' : String(at + 1);                // the next one goes after this one
    itemNote = { id: t.Id, text: `Added “${title}” as item ${at + 1}.` };
    insertItem(t, title, at);                                                      // redraws the pane
    $('#detail .add-top-input')?.focus();
  };
  topText.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); topAdd(); } });
  topAfter.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); topAdd(); } });
  const addTop = el('div', { class: 'add-top-wrap' },
    el('div', { class: 'add-top' }, topText, el('label', { class: 'after-label' }, el('span', { text: 'after #' }), topAfter),
      el('button', { class: 'chip on add-top-btn', type: 'button', text: 'Add', onclick: topAdd })),
    el('div', { class: 'hint', text: itemNote && itemNote.id === t.Id ? itemNote.text : 'Type the item and tap Add. “after #” is the number of the item it goes after: blank = at the end, 0 = at the very top.' }));
  pane.replaceChildren(el('div', { class: 'd-wrap' },
    el('div', { class: 'd-top' },
      el('button', { class: 'link', text: '‹ Back', onclick: () => select(null) }),
      el('button', { class: 'link', text: t.Completed ? 'Mark not done' : 'Mark done', onclick: () => store.setCompleted(t, !t.Completed) })),
    titleBox,
    !demo && t.Items?.length && store.status.state !== 'synced' && store.status.state !== 'syncing'
      ? el('div', { class: 'stale-warn', role: 'status', text: `Not synced (${store.status.text || 'waiting'}). This list may be out of date until the line at the top says Synced.` }) : null,
    t.Items?.length || itemNote?.id === t.Id ? addTop : null,
    el('div', { class: 'field' }, el('span', { class: 'f-label', text: 'Date' }), dateIn, timeIn,
      el('button', { class: 'chip', text: 'Clear', onclick: () => store.update(t, { StartDate: null, DueDate: null, IsAllDay: true }) })),
    el('div', { class: 'field chips' }, quick('Today', 0), quick('Tomorrow', 1), quick('Next week', 7)),
    el('div', { class: 'field' }, el('span', { class: 'f-label', text: 'Reminder' }), remSel),
    remHint ? el('div', { class: 'hint', text: remHint }) : null,
    t.Repeat ? el('div', { class: 'field' }, el('span', { class: 'f-label', text: 'Repeats' }), el('span', { text: D.describeRepeat(t.Repeat) })) : null,
    el('div', { class: 'field' }, el('span', { class: 'f-label', text: 'Priority' }),
      ...[5, 3, 1, 0].map(p => el('button', { class: `chip prio ${PRIORITY[p][1]}` + (t.Priority === p ? ' on' : ''), text: PRIORITY[p][0], onclick: () => store.update(t, { Priority: p }) }))),
    el('div', { class: 'field' }, el('span', { class: 'f-label', text: 'List' }), listSel),
    el('div', { class: 'f-label block', text: `Checklist${t.Items?.length ? `  ${t.Items.filter(i => i.Done).length}/${t.Items.length}` : ''}` }),
    ...items, addItem,
    el('div', { class: 'f-label block', text: 'Notes' }), notes,
    /!\[image\]\(pim-image:/.test(t.Notes || '') ? el('div', { class: 'hint', text: 'Pictures in this note show on the PC. Their lines here start with ![image] - leave those lines as they are.' }) : null,
    t.Deleted ? el('button', { class: 'wide', text: 'Restore from Trash', onclick: () => store.restore(t) })
      : el('button', { class: 'wide danger', text: 'Move to Trash', onclick: () => { store.trash(t); select(null); } })));
}

let addAfter = '';          // the "after #" box of the top Add row, kept between adds
let itemNote = null;        // { id, text }: what the last add did, shown under the top Add row
const newItemId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
/** Puts a new checklist item so that `at` items stay above it (0 = first, items.length = last). Returns the index used. */
function insertItem(t, title, at) {
  const items = [...(t.Items || [])], i = Math.min(Math.max(at, 0), items.length);
  items.splice(i, 0, { Id: newItemId(), Title: title, Done: false });
  store.update(t, { Items: items });
  return i;
}

/** From the pencil: add items one after another, each directly below the one before. */
function addBelowSheet(t, i, note = '') {
  const input = el('input', { class: 'amount edit-title', type: 'text', placeholder: 'New item', enterkeyhint: 'done', autocomplete: 'off', 'aria-label': 'New item' });
  const add = () => {
    const title = input.value.trim();
    if (!title) { input.focus(); return; }
    const at = insertItem(t, title, i + 1);
    addBelowSheet(t, at, `Added “${title}” as item ${at + 1}. Add another below it, or tap Done.`);
  };
  sheetCard(`Add below item ${i + 1}`, el('div', { class: 'hint', text: note || `The new item goes between item ${i + 1} and item ${i + 2}.` }), input,
    el('div', { class: 'chips' }, el('button', { class: 'chip on', text: 'Add', onclick: add }), el('button', { class: 'chip', text: 'Done', onclick: () => ($('#sheet').hidden = true) })));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  input.focus();
}

/** The pencil on a checklist item: rename it or delete it. */
function editItemSheet(t, i) {
  const it = t.Items[i];
  if (!it) return;
  const input = el('input', { class: 'amount edit-title', type: 'text', value: it.Title, enterkeyhint: 'done', autocomplete: 'off', 'aria-label': 'Item name' });
  const close = () => ($('#sheet').hidden = true);
  const save = () => {
    const title = input.value.trim();
    if (!title) { input.focus(); return; }
    close();
    if (title !== it.Title) store.update(t, { Items: t.Items.map((x, j) => j === i ? { ...x, Title: title } : x) });
  };
  const remove = () => { close(); store.update(t, { Items: t.Items.filter((_, j) => j !== i) }); };
  // "Save" here once renamed the item when a new one was meant (2026-12-29), so the two choices are spelled out.
  const addNew = () => {
    const title = input.value.trim();
    if (!title || title === it.Title) { addBelowSheet(t, i); return; }
    const at = insertItem(t, title, i + 1);
    addBelowSheet(t, at, `Added “${title}” as item ${at + 1}; “${it.Title}” is still item ${i + 1}. Add another, or tap Done.`);
  };
  sheetCard(`Item ${i + 1}: ${it.Title}`, input,
    el('div', { class: 'hint', text: `Rename replaces “${it.Title}”. To keep it and add something new, tap Add as a new item.` }),
    el('div', { class: 'chips' },
      el('button', { class: 'chip on', text: 'Rename', onclick: save }),
      el('button', { class: 'chip on', text: '+ Add as a new item', onclick: addNew }),
      el('button', { class: 'chip danger', text: 'Delete item', onclick: remove }),
      el('button', { class: 'chip', text: 'Cancel', onclick: close })));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  input.focus(); input.select();
}

function openListsSheet() {
  const sheet = $('#sheet');
  const c = counts();
  const item = (key, label, count, color) => el('button', { class: 'sheet-item', 'data-list': key.startsWith('list:') ? key.slice(5) : null, onclick: () => { sheet.hidden = true; go(key); } },
    key.startsWith('list:') ? el('span', { class: 'grip', 'aria-label': 'Drag to move', text: '⋮⋮' }) : null,
    color ? el('span', { class: 'dot', style: `background:${color}` }) : null, el('span', { class: 'nav-label', text: label }), count ? el('span', { class: 'count', text: String(count) }) : null);
  sheet.replaceChildren(el('div', { class: 'sheet-card' },
    el('div', { class: 'sheet-head' }, el('span', { text: 'Lists' }), el('button', { class: 'link', text: 'Done', onclick: () => (sheet.hidden = true) })),
    item('all', 'All', c.all),
    ...store.lists.filter(l => !l.IsInbox).map(l => item('list:' + l.Id, l.Name, store.open.filter(t => t.ListId === l.Id).length, l.Color)),
    item('completed', 'Completed'), item('trash', 'Trash'),
    el('div', { class: 'sheet-foot' },
      el('button', { class: 'link', text: 'Sync now', onclick: () => { sheet.hidden = true; store.sync(); } }),
      el('button', { class: 'link', text: 'Skin', onclick: openSkinSheet }),
      alertsLabel() ? el('button', { class: 'link', text: alertsLabel(), onclick: turnOnAlerts }) : null,
      A.hasSignedInBefore() ? el('button', { class: 'link', text: 'Sign out', onclick: () => { A.signOut(); location.reload(); } }) : null,
      el('div', { class: 'hint', text: `This device: ${store.device.name} (${store.device.id})` }))));
  sheet.hidden = false;
  sheet.onclick = e => { if (e.target === sheet) sheet.hidden = true; };
}

/** A miniature of PIM in a skin's colours (the tile carries data-skin, so the skin's CSS variables apply inside it). */
function skinPreview(id) {
  const row = (w, sel) => el('div', { class: 'sp-row' + (sel ? ' sel' : '') }, el('i'), el('b', { style: `width:${w}%` }));
  return el('div', { class: 'skin-prev', 'data-skin': id }, el('div', { class: 'sp-side' }),
    el('div', { class: 'sp-main' }, el('div', { class: 'sp-title' }), row(70), row(55, true), row(80), row(45)));
}

/** Skin picker: tap a tile and the whole page switches at once. Saved on this device only. */
function openSkinSheet() {
  const S = window.PIMSkins;
  const tiles = S.list.map(s => el('button', { class: 'skin-tile' + (S.current.id === s.id ? ' on' : ''), 'aria-pressed': S.current.id === s.id ? 'true' : 'false',
    onclick: () => { S.set(s.id); render(); openSkinSheet(); } },
    skinPreview(s.id),
    el('div', { class: 'skin-name' }, el('span', { text: s.name }), S.current.id === s.id ? el('em', { text: '✓ In use' }) : null),
    el('div', { class: 'skin-mood', text: s.mood })));
  sheetCard('Skin', el('div', { class: 'hint', text: 'A skin changes the colours only; your tasks stay the same. Saved on this device.' }),
    el('div', { class: 'skin-grid' }, ...tiles));
}

function go(key) {
  view = key; selected = null; quickDate = null; localStorage.setItem('pim.view', key);
  // The Groceries list opens straight onto its biggest checklist: the checklist is what you came for.
  if (key.startsWith('list:') && /^groceries$/i.test(store.list(key.slice(5))?.Name || '')) {
    const big = store.open.filter(t => t.ListId === key.slice(5) && t.Items?.length).sort((a, b) => b.Items.length - a.Items.length)[0];
    if (big) selected = big.Id;
  }
  render();
}
function select(id) { if (id !== selected) itemNote = null; selected = id; render(); if (id) $('#detail').scrollTop = 0; }

function renderStatus() {
  const s = store.status, bar = $('#status');
  bar.dataset.state = s.state;
  bar.replaceChildren(...[el('span', { class: 'sdot' }), el('span', { text: s.text || (demo ? 'Demo data - not synced' : '') }),
    s.state === 'signin' ? el('button', { class: 'chip on', text: 'Sign in', onclick: () => A.startSignIn(false) }) : null].filter(Boolean));
}

// ---- quick add ---------------------------------------------------------------------------------------
function setupQuickAdd() {
  const input = $('#quick-input');
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    const start = quickDate === 'today' ? D.today() : quickDate === 'tomorrow' ? D.addDays(D.today(), 1) : null;
    const listId = view.startsWith('list:') ? view.slice(5) : view === 'inbox' ? store.inbox.Id : null;
    store.addTask(input.value.trim(), { listId, start });
    input.value = '';
  });
  for (const b of document.querySelectorAll('#quick .chip')) b.addEventListener('click', () => { quickDate = b.dataset.date; renderMain(); input.focus(); });
}

// ---- reminders ---------------------------------------------------------------------------------------
// While the page is open (or woken) it shows the same pop-up as PIM on the PC. A page cannot ring while it is closed;
// the "PIM Reminders" calendar covers that on devices whose Calendar app has the Outlook account.
const FIRED = 'pim.fired';
const fired = new Set((() => { try { return JSON.parse(localStorage.getItem(FIRED) || '[]'); } catch { return []; } })());
function rememberFired() {
  const cutoff = Date.now() - 3 * 86400000;
  const keep = [...fired].filter(k => Number(k.split('@')[1]) > cutoff);
  fired.clear(); keep.forEach(k => fired.add(k));
  try { localStorage.setItem(FIRED, JSON.stringify(keep)); } catch { /* storage unavailable */ }
}
function checkReminders() {
  if (demo || !store.data.tasks.length) return;
  for (const { task, at } of R.dueReminders(store.data.tasks, new Date(), fired)) {
    fired.add(R.keyFor(task, at));
    showReminder(task);
    try {
      if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible')
        navigator.serviceWorker?.ready.then(r => r.showNotification('Reminder', { body: task.Title, tag: task.Id, icon: 'icons/icon-192.png?v=cards' }));
    } catch { /* notifications unavailable */ }
  }
  rememberFired();
}
function showReminder(t) {
  const host = $('#reminders') || document.body.appendChild(el('div', { id: 'reminders' }));
  const card = el('div', { class: 'reminder', role: 'alert' },
    el('div', { class: 'rem-kind', text: '🔔 Reminder' }),
    el('div', { class: 'rem-title', text: t.Title }),
    el('div', { class: 'rem-when', text: D.label(t) }),
    el('div', { class: 'rem-btns' },
      el('button', { class: 'chip', text: 'Dismiss', onclick: () => card.remove() }),
      el('button', { class: 'chip', text: 'Snooze 10 min', onclick: () => { card.remove(); setTimeout(() => { if (!t.Completed && !t.Deleted) showReminder(t); }, 10 * 60000); } }),
      el('button', { class: 'chip on', text: 'Complete', onclick: () => { card.remove(); store.setCompleted(t, true); } })));
  host.append(card);
}
if (demo) window.__pimShowReminder = showReminder;   // demo only: lets the UI test show the pop-up
function alertsLabel() { return !('Notification' in window) ? null : Notification.permission === 'granted' ? 'Alerts: on' : Notification.permission === 'denied' ? 'Alerts: blocked in Settings' : 'Turn on alerts'; }
async function turnOnAlerts() { try { await Notification.requestPermission(); } catch { /* not allowed here */ } openListsSheet(); }

// ---- drag to reorder (tasks in a list, checklist items, lists) -------------------------------------------
const idsIn = (box, sel, attr) => [...box.querySelectorAll(sel)].map(r => r.getAttribute(attr));
S.sortable($('#list'), '.row[data-id]', '.grip', (f, t) => store.reorderTasks(S.moved(idsIn($('#list'), '.row[data-id]', 'data-id'), f, t)));
S.sortable($('#detail'), '.item[data-i]', '.grip', (f, to) => { const t = selected && store.task(selected); if (t) store.update(t, { Items: S.moved(t.Items, f, to) }); });
S.sortable($('#sidebar'), '.nav-item[data-list]', '.grip', (f, t) => store.reorderLists(S.moved(idsIn($('#sidebar'), '.nav-item[data-list]', 'data-list'), f, t)));
S.sortable($('#sheet'), '.sheet-item[data-list]', '.grip', (f, t) => { store.reorderLists(S.moved(idsIn($('#sheet'), '.sheet-item[data-list]', 'data-list'), f, t)); openListsSheet(); });
document.addEventListener('pointerup', () => { if (renderLater) { renderLater = false; setTimeout(render, 0); } }, true);
document.addEventListener('pointercancel', () => { if (renderLater) { renderLater = false; setTimeout(render, 0); } }, true);

// ---- start -------------------------------------------------------------------------------------------
store.addEventListener('data', render);
let wasOk = null;   // redraw the details (for the "Not synced" warning) only when that changes, and never while typing
const okNow = () => ['synced', 'syncing'].includes(store.status.state);
store.addEventListener('status', () => { renderStatus();
  if (okNow() !== wasOk && selected && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) { wasOk = okNow(); renderDetail(); } if (!store.data.tasks.length) renderMain(); if (store.status.state === 'signin') renewSignIn(); });

/**
 * Microsoft ends a browser app's sign-in after 24 hours. A page left open longer (a Home Screen / Dock app that is
 * never closed) then stopped syncing until it was reopened, because only reopening renewed it (seen on the MacBook,
 * 2026-12-21). Now the open page renews it itself: a quick trip to Microsoft and back, at most every 10 minutes,
 * never while you are typing or dragging.
 */
function renewSignIn() {
  if (demo || !A.hasSignedInBefore() || S.dragging) return;
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  if (Date.now() - Number(localStorage.getItem('pim.silentAt') || 0) < 10 * 60000) return;
  localStorage.setItem('pim.silentAt', String(Date.now()));
  A.startSignIn(true);
}
setupQuickAdd();
render();
renderStatus();

if (!demo) {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  (async () => {
    let result = null;
    try { result = await A.handleRedirect(); } catch (e) { store.setStatus('problem', 'Sign-in failed: ' + e.message); }
    if (result === 'needs-sign-in' || (!A.hasSignedInBefore() && result !== 'signed-in')) { store.setStatus('signin', 'Sign in to sync with your PCs'); return; }
    let token = null;
    try { token = await A.getToken(); } catch { /* handled below */ }
    if (!token) {
      // The 24-hour browser sign-in has run out: go to Microsoft and straight back, once per visit.
      if (!sessionStorage.getItem('pim.silent')) { sessionStorage.setItem('pim.silent', '1'); A.startSignIn(true); return; }
      store.setStatus('signin', 'Sign in to sync');
      return;
    }
    sessionStorage.removeItem('pim.silent');
    store.sync();
    setInterval(checkReminders, 15000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReminders(); });
    store.addEventListener('data', checkReminders);
    setInterval(() => { if (document.visibilityState === 'visible') store.sync(); }, 15000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') store.sync(); });
    addEventListener('online', () => store.sync());
  })();
}

// Demo data for screenshots and a first look (?demo). Nothing here is real, and demo mode never syncs.
function loadDemo(s) {
  const d = D.today(), at = (n, h = 0, m = 0) => D.format(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m));
  const L = (Id, Name, Color, IsInbox = false, SortOrder = 0) => ({ Id, Name, Color, ViewMode: 'list', SortOrder, IsInbox, Sections: [] });
  s.data.lists = [L('inbox', 'Inbox', '#5B5BD6', true), L('work', 'Work', '#2F7FED', false, 1), L('home', 'Personal', '#1FA37A', false, 2), L('proj', 'Home Projects', '#EA7A2B', false, 3)];
  let n = 0;
  const T = (Title, ListId, StartDate, extra = {}) => ({ Id: 'demo' + n++, ListId, SectionId: null, Title, Notes: '', Priority: 0, Completed: false, CompletedTime: null,
    StartDate, DueDate: null, IsAllDay: true, Repeat: null, ReminderMinutes: null, Tags: [], Items: [], SortOrder: n * 2 ** 32, Created: at(0), Modified: at(0), Deleted: false, ...extra });
  s.data.tasks = [
    T('Submit expense report', 'work', at(-2), { Priority: 5 }),
    T('Call the bank', 'inbox', at(-1), { Priority: 3 }),
    T('Weekly team sync', 'work', at(0, 9), { IsAllDay: false, DueDate: at(0, 10), Repeat: 'FREQ=WEEKLY;BYDAY=MO' }),
    T('Pick up groceries', 'home', at(0), { Items: [{ Id: 'i1', Title: 'Milk', Done: true }, { Id: 'i2', Title: 'Eggs', Done: false }, { Id: 'i3', Title: 'Bread', Done: false }] }),
    T('Morning run', 'home', at(0, 7), { IsAllDay: false, Repeat: 'FREQ=DAILY', Priority: 1 }),
    T('Fix the leaky faucet', 'proj', at(1), { Priority: 3 }),
    T('Dentist', 'home', at(3, 15), { IsAllDay: false }),
    T('Plan the garden', 'proj', null),
    T('Read 20 pages', 'home', at(0), { Completed: true, CompletedTime: at(0, 8) }),
  ];
  const Hb = (Id, Name, Color, extra = {}) => ({ Id, Name, Color, Frequency: 'days', Days: 127, TimesPerWeek: 3, IntervalDays: 2, Goal: 1, Unit: 'Count', CheckMode: 'all', Step: 1,
    Section: 'Others', Reminder: null, StartDate: at(-20), GoalDays: null, AskLog: false, Archived: false, SortOrder: 0, Created: at(-20), ...extra });
  s.data.habits = [Hb('hr', 'Read', '#2F7FED', { Goal: 10, Unit: 'Pages', CheckMode: 'manual', Section: 'Night', SortOrder: 1 }),
    Hb('hw', 'Drink water', '#12A5B0', { Goal: 8, Unit: 'Glasses', CheckMode: 'auto', SortOrder: 2 }),
    Hb('he', 'Exercise', '#EA7A2B', { Days: 0b0101010, Section: 'Morning', SortOrder: 3 })];
  for (let i = 1; i <= 12; i++) {
    const day = D.addDays(D.today(), -i);
    if (i % 4) H.set(s.data, s.data.habits[0], day, 10 + (i % 3) * 2);
    H.set(s.data, s.data.habits[1], day, i % 5 ? 8 : 5);
    if (H.isScheduled(s.data.habits[2], day) && i !== 5) H.set(s.data, s.data.habits[2], day, 1);
  }
  H.set(s.data, s.data.habits[1], D.today(), 3);
  s.setStatus('demo', 'Demo data - not synced');
}
