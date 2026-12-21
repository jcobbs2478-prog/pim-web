// Which task reminders are due, the same rule as PIM on the PC (MainWindow.CheckReminders): a reminder rings at
// start time minus its minutes (all-day tasks: 9:00 AM that day). A page cannot be woken while closed or asleep, so
// instead of "since the page opened" this shows anything that fell due in the last `lookback` minutes and has not been shown.
import * as D from './dates.js';

export function alertTime(t) {
  const start = D.parse(t.StartDate);
  if (!start || t.ReminderMinutes == null) return null;
  const base = t.IsAllDay ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), 9) : start;
  return new Date(base.getTime() - t.ReminderMinutes * 60000);
}

export const keyFor = (t, at) => `${t.Id}@${+at}`;

/** Tasks to show now, oldest first. Does not change `fired`; the caller adds the keys it shows. */
export function dueReminders(tasks, now, fired, lookbackMinutes = 30) {
  const out = [];
  for (const t of tasks) {
    if (t.Deleted || t.Completed) continue;
    const at = alertTime(t);
    if (!at || at > now || at < new Date(+now - lookbackMinutes * 60000) || fired.has(keyFor(t, at))) continue;
    out.push({ task: t, at });
  }
  return out.sort((a, b) => a.at - b.at);
}
