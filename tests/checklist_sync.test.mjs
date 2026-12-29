// node tests/checklist_sync.test.mjs [format-2 replica written by PIM] [the same replica upgraded by the C# PIM]
// Checklist items as records of their own (format 3, 2026-12-29), mirroring the C# tests in PIM\tests\PimTests.
import { readFileSync } from 'node:fs';
import { newReplica, materialize, stampLocal, merge, fingerprint, SyncClock, clone, upgrade, problem } from '../js/engine.js';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else { fail++; console.log('FAIL', name, detail); } };
let now = 1_800_000_000_000;
class Dev {
  constructor(id, data) { this.r = newReplica(id, id); this.c = new SyncClock(id, () => now); this.data = data; }
  sync() { return stampLocal(this.r, this.data, this.c); }
  pull(o) { this.sync(); const ch = merge(this.r, o.r); this.c.observe(this.r.MaxT); this.data = materialize(this.r); return ch; }
  task(id) { return this.data.tasks.find(t => t.Id === id); }
  copy() { const d = new Dev(this.c.device, clone(this.data)); d.r = clone(this.r); d.c = this.c; return d; }
}
const I = (Id, Title, Done = false) => ({ Id, Title, Done });
const titles = (d, id) => d.task(id).Items.map(i => (i.Done ? '+' : '') + i.Title).join(',');
const empty = () => ({ lists: [], tasks: [], habits: [], checkIns: [], focus: [] });

const pc = new Dev('PC', { ...empty(), lists: [{ Id: 'inbox', Name: 'Inbox', IsInbox: true }], tasks: [{ Id: 'g', ListId: 'inbox', Title: 'My grocery list', Items: [I('a', 'Milk'), I('b', 'Bread'), I('c', 'Eggs')] }] });
pc.sync();
const ph = new Dev('PH', empty()); ph.pull(pc);
check('joins with items in order', titles(ph, 'g') === 'Milk,Bread,Eggs', titles(ph, 'g'));
check('no Items field written', !('Items' in pc.r.Records['task:g']));

now += 1000;
const pg = ph.task('g');
pg.Items.unshift(I('x', 'Crest toothpaste')); pg.Items.push(I('y', 'Cheetos'));
pg.Items.find(i => i.Id === 'b').Title = 'Hawaiian bread';
const eggs = pg.Items.splice(pg.Items.findIndex(i => i.Id === 'c'), 1)[0]; pg.Items.splice(1, 0, eggs);
ph.sync();
now += 1000;
pc.task('g').Items.push(I('z', 'Blueberries')); pc.task('g').Items.find(i => i.Id === 'a').Done = true; pc.sync();
pc.pull(ph); ph.pull(pc);
check('concurrent edits all survive', titles(pc, 'g') === 'Crest toothpaste,Eggs,+Milk,Hawaiian bread,Cheetos,Blueberries', titles(pc, 'g'));
check('converge', fingerprint(pc.r) === fingerprint(ph.r));

const stale = new Dev('ST', empty()); stale.pull(pc);
now += 1000; pc.task('g').Items.push(I('w', 'Rubbing alcohol')); pc.task('g').Items = pc.task('g').Items.filter(i => i.Id !== 'y'); pc.sync();
now += 1000; stale.task('g').Items.find(i => i.Id === 'x').Done = true; stale.sync();
pc.pull(stale); stale.pull(pc);
check('a stale copy\'s tick does not drop newer items', titles(pc, 'g') === '+Crest toothpaste,Eggs,+Milk,Hawaiian bread,Blueberries,Rubbing alcohol', titles(pc, 'g'));
check('stale copy converges', fingerprint(pc.r) === fingerprint(stale.r));

now += 1000;
const g2 = pc.task('g').Items; g2.unshift(g2.pop());
const t0 = pc.r.MaxT; pc.sync();
const stamped = Object.entries(pc.r.Records).filter(([k]) => k.startsWith('item:g/')).flatMap(([k, rec]) => Object.entries(rec).filter(([, f]) => f.t > t0).map(([n]) => `${k}.${n}`));
check('a move stamps one field', stamped.length === 1 && stamped[0] === 'item:g/w.Pos', stamped.join(' '));

now += 1000; pc.task('g').Items = pc.task('g').Items.filter(i => i.Id !== 'z'); pc.sync();
now += 1000; ph.pull(stale); ph.task('g').Items.find(i => i.Id === 'z').Title = 'Blue berries'; ph.sync();
pc.pull(ph); ph.pull(pc);
check('delete beats unseen rename', !pc.task('g').Items.some(i => i.Id === 'z') && fingerprint(pc.r) === fingerprint(ph.r));

now += 1000; pc.task('g').Items.splice(2, 0, I('p1', 'Soup')); pc.sync();
now += 1; ph.task('g').Items.splice(2, 0, I('p2', 'Pizza')); ph.sync();
now += 1; stale.task('g').Items.find(i => i.Id === 'a').Done = false; stale.task('g').Items.unshift(I('p3', 'Water')); stale.sync();
const prints = new Set(), lists = new Set();
for (const order of ['ABC', 'CBA', 'BCA']) {
  const d = { A: pc.copy(), B: ph.copy(), C: stale.copy() };
  for (let round = 0; round < 2; round++) for (const x of order) for (const y of order) if (x !== y) d[x].pull(d[y]);
  for (const k of 'ABC') { prints.add(fingerprint(d[k].r)); lists.add(titles(d[k], 'g')); }
}
check('3 devices converge in any order', prints.size === 1 && lists.size === 1, [...lists].join(' | '));
check('all three inserts present', ['Soup', 'Pizza', 'Water'].every(w => [...lists][0].includes(w)));

const rt = pc.copy(); rt.r = JSON.parse(JSON.stringify(pc.r)); rt.data = materialize(rt.r);
check('reloaded replica sees no phantom edits', !rt.sync());

now += 1000; pc.task('g').Items.push(I('a', 'Milk again')); pc.sync();
check('duplicate item id kept as its own item', pc.task('g').Items.filter(i => i.Title.startsWith('Milk')).length === 2 && new Set(pc.task('g').Items.map(i => i.Id)).size === pc.task('g').Items.length);

// ---- devices still on format 2 ----------------------------------------------------------------------
const v2 = (t, d, items) => ({ Format: 2, Device: d, MaxT: t, Records: { 'task:L': { $del: { v: false, t, d }, Id: { v: 'L', t, d }, Title: { v: 'Shop', t, d }, ListId: { v: 'inbox', t, d }, Items: { v: items, t, d } } } });
const T = now += 10_000;
const own = v2(T, 'N', [I('a', 'Milk'), I('b', 'Bread', true)]);
check('legacy: upgrade converts the Items field', upgrade(own) && own.Records['item:L/a'] && own.Records['item:L/b'] && own.Format === 3);
const n = new Dev('N', empty()); n.r = own; n.c.observe(own.MaxT); n.data = materialize(own);
check('legacy: upgraded checklist reads back', titles(n, 'L') === 'Milk,+Bread', titles(n, 'L'));
check('legacy: no phantom edits after upgrade', !n.sync());
now += 1000; n.task('L').Items = n.task('L').Items.filter(i => i.Id !== 'b'); n.task('L').Items.push(I('e', 'Eggs')); n.sync();
const oldDev = { r: v2(T, 'O', [I('a', 'Milk'), I('b', 'Bread', true)]) };
n.pull(oldDev);
check('legacy: a stale format-2 file does not bring back a deleted item', titles(n, 'L') === 'Milk,Eggs', titles(n, 'L'));
now += 1000; const T2 = now;
now += 1000; n.task('L').Items.push(I('f', 'Flour')); n.sync();
oldDev.r = v2(T2, 'O', [I('a', 'Oat milk', true), I('c', 'Cheese')]);
n.pull(oldDev);
check('legacy: newer old-version edit applies, later items stay', titles(n, 'L') === '+Oat milk,Cheese,Flour', titles(n, 'L'));
check('legacy: reading it again changes nothing', !n.pull(oldDev));

// ---- the same real file, upgraded by both engines -----------------------------------------------------
const [, , real2, realCs] = process.argv;
if (real2 && realCs) {
  const js = JSON.parse(readFileSync(real2, 'utf8').replace(/^\uFEFF/, ''));
  const cs = JSON.parse(readFileSync(realCs, 'utf8').replace(/^\uFEFF/, ''));
  check('real: C# upgraded file is sound for the phone', problem(cs) === null, String(problem(cs)));
  upgrade(js);
  check('real: phone and PC upgrade the real file identically', fingerprint(js) === fingerprint(cs));
  const phone = newReplica('webtest1', 'Test'); merge(phone, cs);
  const data = materialize(phone), clock = new SyncClock('webtest1'); clock.observe(phone.MaxT);
  check('real: no phantom edits on the phone after reading the PC\'s format-3 file', !stampLocal(phone, data, clock));
  const big = data.tasks.find(t => t.Id === '537b712f7f339725');
  check('real: My grocery list reads back with its items', big && big.Items.length >= 150 && big.Items[0].Title.startsWith('Crest'), big ? `${big.Items.length} ${big.Items[0]?.Title}` : 'missing');
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail);
