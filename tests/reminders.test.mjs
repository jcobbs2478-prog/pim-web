// Usage: node tests/reminders.test.mjs
import * as R from '../js/reminders.js';
import * as D from '../js/dates.js';
let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) pass++; else { fail++; console.log('FAIL', n, d); } };
const at = (h, m = 0, day = 21) => new Date(2026, 11, day, h, m);
const T = (Id, start, extra = {}) => ({ Id, Title: Id, StartDate: D.format(start), IsAllDay: false, ReminderMinutes: 0, Completed: false, Deleted: false, ...extra });
const fired = new Set();
let due = R.dueReminders([T('a', at(11))], at(11, 0, 21), fired);
check('rings at the start time', due.length === 1);
check('not before', R.dueReminders([T('a', at(11))], at(10, 59), fired).length === 0);
check('15 minutes before', R.dueReminders([T('a', at(11), { ReminderMinutes: 15 })], at(10, 45), fired).length === 1);
check('still shown if the page woke up 20 minutes late', R.dueReminders([T('a', at(11))], at(11, 20), fired).length === 1);
check('not shown 40 minutes late', R.dueReminders([T('a', at(11))], at(11, 40), fired).length === 0);
fired.add(R.keyFor(T('a', at(11)), at(11)));
check('shown once', R.dueReminders([T('a', at(11))], at(11, 1), fired).length === 0);
check('all-day rings at 9:00', R.dueReminders([T('b', at(0), { IsAllDay: true })], at(9, 1), new Set()).length === 1 && R.dueReminders([T('b', at(0), { IsAllDay: true })], at(8, 59), new Set()).length === 0);
check('done / trashed / no reminder never ring', R.dueReminders([T('c', at(11), { Completed: true }), T('d', at(11), { Deleted: true }), T('e', at(11), { ReminderMinutes: null })], at(11, 1), new Set()).length === 0);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
