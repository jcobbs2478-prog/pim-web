// Checks the phone's Inbox logic against the PC's (ids must match PIM's InboxPlan.IdFor). Usage: node tests/inbox.test.mjs
import * as I from '../js/inbox.js';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, detail); } };

// The PC wrote this id for "apple:NEW" in its own test run (PimTests: InboxPlan.IdFor).  The same SHA-1 recipe here must agree.
// Known value from the real run: key "x-apple-reminder://DA44A75D-FCFA-47D5-AFD5-970422CEF3D3" -> PC task id 5a9dda12309c4d2a.
check('id matches the PC (measured 2026-12-21)', await I.idFor('apple:x-apple-reminder://DA44A75D-FCFA-47D5-AFD5-970422CEF3D3') === '5a9dda12309c4d2a', await I.idFor('apple:x-apple-reminder://DA44A75D-FCFA-47D5-AFD5-970422CEF3D3'));
check('norm', I.norm('Call  the BANK!') === 'call the bank');

const json = { written: '2026-12-22T08:00:00', device: 'Mac', reminders: [
  { id: 'A', list: 'Family', title: 'Birthday card', notes: 'for Mom', due: '2026-12-23T00:00:00', allDayDue: '2026-12-23T00:00:00', priority: 1, created: '2026-12-22T07:00:00' },
  { id: 'B', list: 'Reminders', title: 'Dentist', notes: null, due: '2026-12-23T14:30:00', allDayDue: '2026-12-23T00:00:00', priority: 0, created: '2026-12-22T07:00:00' },
  { id: 'C', list: 'Reminders', title: 'Old pooled', due: null, allDayDue: null, priority: 0, created: '2026-11-01T09:00:00' },
  { id: 'D', list: 'Reminders', title: 'call the PLUMBER', due: null, allDayDue: null, priority: 0, created: '2026-12-22T07:00:00' },
  { id: 'E', list: 'Reminders', title: '  ', created: '2026-12-22T07:00:00' },
] };
const { items, written } = I.readApple(json);
check('read: skips blank titles', items.length === 4 && written.getHours() === 8);
check('read: midnight due = all day, high priority, notes kept', items[0].allDay && items[0].priority === 5 && items[0].notes.includes('for Mom') && items[0].notes.includes('"Family"'));
check('read: timed due keeps its time although allDayDue is set', !items[1].allDay && items[1].start.getHours() === 14 && items[1].start.getMinutes() === 30);

const data = { lists: [{ Id: 'inbox', IsInbox: true }, { Id: 'home', Name: 'Home' }, { Id: 'mc', Name: 'MultiCharts' }],
  tasks: [{ Id: 'x', ListId: 'inbox', Title: 'Call the plumber', Items: [], Tags: [] }] };
const ledger = { seen: {} };
const now = new Date(2026, 11, 22, 9, 0, 0);
let plan = await I.planApple(items, data, new Set(['x']), ledger, now);
check('plan: only the new reminders come in', plan.tasks.map(t => t.Title).join() === 'Birthday card,Dentist', plan.tasks.map(t => t.Title).join());
check('plan: counts', plan.counts.old === 1 && plan.counts.sameTitle === 1 && plan.counts.added === 2);
check('plan: timed one rings at its start, all-day one does not', plan.tasks[1].ReminderMinutes === 0 && plan.tasks[0].ReminderMinutes === null && plan.tasks.every(t => t.ListId === 'inbox' && t.FileTo === null));
plan = await I.planApple(items, data, new Set(['x']), ledger, now);
check('plan: pressing again adds nothing', plan.tasks.length === 0 && plan.counts.known >= 2);
const known = new Set([await I.idFor('apple:A')]);
plan = await I.planApple(items, data, known, { seen: {} }, now);
check('plan: an id the PC already added (or deleted for good) is known', !plan.tasks.some(t => t.Title === 'Birthday card'));

// Suggestion and filing.
const d2 = { lists: data.lists, tasks: [
  ...['Mow the lawn', 'Fix the garage door', 'Clean the gutters on the house'].map((Title, i) => ({ Id: 'h' + i, ListId: 'home', Title, Tags: [], Notes: '' })),
  ...['Compile the Parabolic indicator', 'Backtest the MultiCharts strategy', 'Fix the MultiCharts indicator plots'].map((Title, i) => ({ Id: 'm' + i, ListId: 'mc', Title, Tags: [], Notes: '' })),
  { Id: 'i1', ListId: 'inbox', Title: 'Fix the MultiCharts indicator compile error', Tags: [], Notes: '' },
  { Id: 'i2', ListId: 'inbox', Title: 'Something unrelated entirely', Tags: [], Notes: '', FileTo: 'home' },
  { Id: 'i3', ListId: 'inbox', Title: 'Mow the lawn again', Tags: [], Notes: '', FileTo: 'inbox' },
  { Id: 'i4', ListId: 'inbox', Title: 'Zebra quantum', Tags: [], Notes: '' }] };
const fp = I.filingPlan(d2, new I.Suggester(d2));
check('file: suggestion from the words', fp.some(x => x.task.Id === 'i1' && x.list.Id === 'mc' && !x.chosen));
check('file: a chosen list wins', fp.some(x => x.task.Id === 'i2' && x.list.Id === 'home' && x.chosen));
check('file: keep in Inbox stays; no known words = stays', fp.every(x => x.task.Id !== 'i3' && x.task.Id !== 'i4'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
