# PIM for iPhone and iPad

**https://jcobbs2478-prog.github.io/pim-web/**

The phone and tablet version of [PIM](../PIM), Jerry's Windows task manager. It is a web page you add to the Home
Screen, and it syncs with PIM on the PCs through OneDrive. **This repository holds only code.** Your tasks are never
here: they live in your own OneDrive, behind your Microsoft sign-in.

## How it works

- **Sign-in:** standard Microsoft sign-in for browser apps (authorization code + PKCE). The app registration
  "PIM Sync" accepts personal Microsoft accounts only and has one permission, `Files.ReadWrite.AppFolder`: the page
  can read and write `OneDrive\Apps\PIM Sync` and nothing else in OneDrive. Its client id in `js/auth.js` is public
  by design; a browser app has no secret.
- **Sync:** the phone is a sync device like each PC. It reads every other device's newest file from
  `Apps\PIM Sync\devices`, merges field by field (newer stamp wins), and uploads its own edits as a new file
  `devices\<iPhone|iPad>-<id>\v<time>.json`, keeping the newest two. The rules in `js/engine.js` are a line-by-line
  port of PIM's `SyncEngine.cs`, checked against real PIM files (`tests/engine.test.mjs`, `tests/compat_write.mjs`).
- **When:** on opening, every 15 s while the page is on screen, when you come back to it, and 0.8 s after an edit.
- **Offline:** the page and your tasks are kept on the device; edits made offline upload when you are back online.
- **Month:** the Month tab (and the sidebar on an iPad) shows a month grid with a coloured dot per task (up to 3, then +); tap a day to list its tasks underneath, ‹ › change month, Today jumps back.
- **Habits:** the Habits tab (and the top of Today) lists your habits; tap the circle to check in (an amount habit
  asks how much), tap a habit for its month, where any past day can be checked or undone. Habits are created and
  edited in PIM on the PC. Rules in `js/habits.js`, ported from PIM's `HabitLogic.cs`.
- **Skins:** the same seven colour schemes as PIM on the PC (Classic, iCloud Sky, Coral Sunset, Sage Garden, Lavender Mist,
  Midnight, Aurora). Phone: Lists tab > **Skin**; iPad: **Skin** at the bottom of the sidebar. Tap a tile and the page
  switches at once. Kept per device (`localStorage` `pim.skin`); `js/skin.js` applies it in `<head>` before the page
  paints. Classic follows the device's light/dark setting; the others float the panels as cards on a gradient.
- **Record kinds:** each sync file says which kinds of record its writer knows (`Format` 2 = lists, tasks, habits,
  check-ins, focus records). Records of a kind a file's writer did not know are ignored when it is merged, so an older
  device cannot delete them; same rule as the PC.
- **Bad files:** a device file that is not a sound replica (missing records or fields, or from a newer format) is skipped and
  counted in the status line, never merged, so one damaged file cannot stop sync. A damaged saved state on the device is
  set aside (`pim.state.unreadable`) and the page starts clean instead of staying blank.
- **24-hour sign-in:** Microsoft limits browser apps to 24 hours per sign-in. After that the page goes to Microsoft
  and straight back without asking, as long as Microsoft remembers you on this device.

## Not (yet) on the phone

Creating or editing habits, the Pomodoro timer (the focus record syncs and is kept, but is not shown), reminders (a web
page cannot schedule notifications without a server), pictures in notes (their lines show as
`![image](pim-image:...)`; leave them alone and they stay on the PC), Kanban, timeline, week/day calendar and matrix views,
tags, and the PC's plain-English quick add (the phone has Today / Tomorrow / No date buttons instead).

## Develop

Static files, no build step. `python -m http.server 8765 --bind 127.0.0.1`, then open
`http://127.0.0.1:8765/?demo=1` for demo data (never syncs) or without `?demo` to sign in (that address is registered
for sign-in too). Tests: `node tests/engine.test.mjs <a replica written by PIM>`, `node tests/habits.test.mjs <a replica with habits>`,
`node tests/store.test.mjs` (damaged or full device storage), `node tests/compat_habits.mjs <replica> <test sync folder>` (then start PIM on that folder) and
`python tests/ui_demo.py http://127.0.0.1:8765/ shots`, `python tests/skins_demo.py http://127.0.0.1:8765/ shots\skins` (every skin, phone and iPad).

## Inbox buttons and reminder pop-up (2026-12-21)

- **Inbox** now has **Bring in new tasks** (Apple Reminders, from the Mac's `apple-reminders.json` in PIM's OneDrive folder; Obsidian
  and Outlook lists come in through PIM on a PC) and **File reviewed tasks**. Each Inbox row shows where it will go (tap to choose,
  grey italic with "?" = PIM's suggestion). Same ids and rules as the PC (`js/inbox.js`, tests `tests/inbox.test.mjs`), so a PC and a
  phone never import the same reminder twice. The first press may show nothing new: everything older than 2026-12-20 20:00 was already pooled.
- **Reminders ring in the page** while it is open or wakes up (`js/reminders.js`): the PC's pop-up with Dismiss / Snooze 10 min / Complete,
  for anything that fell due in the last 30 minutes and was not shown. A web page cannot ring while it is closed; Lists > *Turn on alerts*
  also sends a system notification when the page is in the background (iOS: only from the Home Screen app). The alarm that rings with
  the app closed is the "PIM Reminders" calendar, which needs the Outlook account's calendars switched on in that device's Calendar app.

## Drag to reorder, and staying signed in (2026-12-21)

- **Drag to reorder** with the grip (⋮⋮) at the left of a row: tasks inside a list (and the Inbox), checklist items in a
  task's details, and the lists themselves (iPad sidebar, phone Lists sheet). Works with a finger or a mouse (Pointer
  Events; `js/sortable.js`); the view scrolls while the finger is held near its top or bottom edge. Same numbering as
  the PC (`SortOrder` = position x 2^32), so the order syncs both ways. A list now shows its own order, like the PC;
  "All", "Today" and "Next 7" still sort by date. Test: `tests/ui_drag.py` (real pointer drags, demo data).
- **Sign-in renewal:** Microsoft ends a browser app's sign-in after 24 hours. A Home Screen / Dock app left open longer
  showed "Sign in to sync" and stopped picking up changes until it was reopened (the MacBook's app had run since
  Dec 20, 17:25). The open page now renews it by itself (a quick trip to Microsoft and back, at most every 10 minutes,
  never while typing or dragging).

## Checklist editing: pencil, Add near the top, add at any position (2026-12-29)

- **Pencil (✎)** at the right of every checklist item: opens *Edit item* with the name in a box (**Save** renames, **Delete item**
  removes it, **Cancel**), and **+ Add an item below this one**, which keeps adding items one under another until *Done*.
- **Add row under the task's title** (shown whenever the task has a checklist), so a 152-item list needs no scrolling:
  type the item, tap **Add** (or Enter). The small **after #** box is the number of the item it goes after: blank = at the end,
  0 = at the very top, 10 = between item 10 and item 11. After an add, the box moves on to the new item's number, so the next
  one lands right behind it. A line under the row says where the last item went. The old box at the bottom still works.
- All of it is the same `Items` field the PC edits, so renames, deletes and inserts sync both ways (Groceries in Outlook
  follows within a minute). Test: `python tests/ui_edit.py <base url> shots`.
- Opening a list named **Groceries** goes straight to its biggest checklist (‹ Back returns to the list's tasks).

## Checklists sync item by item; IndexedDB (2026-12-29)

- **Format 3:** each checklist item is its own sync record (`item:<taskId>/<itemId>`, fields Title, Done, Pos), same
  rules as PIM's `SyncEngine.cs`. A tick at the store on a copy that was behind can no longer replace a newer list; before
  this, the whole checklist was one field and the newest edit won, which is how the grocery list was lost on 2026-12-29.
  Format-2 files from older devices are converted on merge and cannot bring deleted items back. The phone-only merge3
  patch (`js/checklist.js`) is gone; the engine does it for every device.
- **IndexedDB is the main saved copy** (`js/store.js`). Every save goes to IndexedDB and to localStorage with a sequence
  number; on start the newer one wins. Safari's localStorage holds about 5 MB and failed silently once it was full (the
  other cause of the lost list); past 1.5M characters the state is left to IndexedDB alone, so the Microsoft sign-in in
  localStorage always has room. Test: `python tests/ui_storage.py <base url>` (localStorage filled, list survives a relaunch).
- Cache **v16**. Tests: `node tests/checklist_sync.test.mjs <PC replica> <upgraded replica>` proves the phone and the PC
  turn the same file into an identical format-3 replica.
