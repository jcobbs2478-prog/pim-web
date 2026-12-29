// node tests/store_checklist.test.mjs - the 2026-12-29 grocery-list loss, replayed through the phone's Store with format 3:
// a copy that is behind edits a checklist; the newer list from another device must survive sync, and the phone's saved
// state must stay small.
const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const E = await import('../js/engine.js');
const { Store } = await import('../js/store.js');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + d)); };
const I = (Id, Title, Done = false) => ({ Id, Title, Done });
const titles = l => l.map(i => i.Title + (i.Done ? '✓' : '')).join(',');
const step = async s => {   // what sync() does once the network is back (step 2), without the network
  E.stampLocal(s.replica, s.data, s.clock);
  for (const o of Object.values(s.others)) if (o.replica) E.merge(s.replica, o.replica);
  s.clock.observe(s.replica.MaxT);
  s.data = E.materialize(s.replica);
};

// The "old phone": synced once with 3 items.
const s = new Store();
s.sync = async () => {};
s.data.lists = [{ Id: 'g', Name: 'Groceries', Color: '#7CB342', ViewMode: 'list', SortOrder: 1, IsInbox: false, Sections: [] }];
const t = s.addTask('My grocery list', { listId: 'g' });
t.Items = [I('a', 'Rubbing alcohol'), I('b', 'Water'), I('c', 'Bread')];
E.stampLocal(s.replica, s.data, s.clock);
ok('format 3, no Items field in the task record', s.replica.Format === 3 && !('Items' in s.replica.Records['task:' + t.Id]));

// Another phone, later: adds Cheetos at the top and Crest after Rubbing alcohol. Its file is newer.
const p2 = new Store(); p2.sync = async () => {};
p2.device = { id: 'p2', name: 'iPhone' }; p2.replica = E.newReplica('p2', 'iPhone'); p2.clock = new E.SyncClock('p2', () => Date.now() + 60000);
E.merge(p2.replica, s.replica); p2.clock.observe(p2.replica.MaxT); p2.data = E.materialize(p2.replica);
const t2 = p2.data.tasks[0];
t2.Items.splice(0, 0, I('x', 'Cheetos')); t2.Items.splice(2, 0, I('y', 'Crest toothpaste'));
E.stampLocal(p2.replica, p2.data, p2.clock);
s.others = { 'iPhone-p2': { etag: '1', replica: p2.replica } };

// The old phone, not yet synced, ticks Water and renames Bread at the store.
s.data.tasks[0].Items = s.data.tasks[0].Items.map(i => i.Id === 'b' ? { ...i, Done: true } : i.Id === 'c' ? { ...i, Title: 'Hawaiian bread' } : i);
await step(s);
const final = s.data.tasks[0].Items;
ok('newer items kept, the tick and rename from the old phone kept', titles(final) === 'Cheetos,Rubbing alcohol,Crest toothpaste,Water✓,Hawaiian bread', titles(final));

// The other phone then merges the old phone's file: it ends up the same.
E.merge(p2.replica, s.replica);
ok('the other device converges on the same list', titles(E.materialize(p2.replica).tasks[0].Items) === titles(final) && E.fingerprint(p2.replica) === E.fingerprint(s.replica));

// Saving keeps only the other devices' eTags (their full files made the saved state too big for Safari's 5 MB).
s.persist();
const saved = JSON.parse(mem.get('pim.state'));
ok('saved state holds no copies of other devices\' files', Object.values(saved.others).every(o => o.replica === undefined) && saved.others['iPhone-p2'].etag === '1');
const s3 = new Store();
ok('reloaded: eTags kept, no replicas', s3.others['iPhone-p2'].etag === '1' && s3.others['iPhone-p2'].replica === undefined);
ok('reloaded: the list is the same', titles(s3.data.tasks[0].Items) === titles(final));
ok('lastOwn is saved', 'lastOwn' in saved);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
