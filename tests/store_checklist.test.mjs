// node tests/store_checklist.test.mjs - a copy that is behind edits a checklist; the newer list from another device must survive sync.
const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const E = await import('../js/engine.js');
const { Store } = await import('../js/store.js');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + d)); };
const I = (Id, Title, Done = false) => ({ Id, Title, Done });
const titles = l => l.map(i => i.Title + (i.Done ? '✓' : '')).join(',');

// The "old phone": synced once with 3 items.
const s = new Store();
s.sync = async () => {};
s.data.lists = [{ Id: 'g', Name: 'Groceries', Color: '#7CB342', ViewMode: 'list', SortOrder: 1, IsInbox: false, Sections: [] }];
const t = s.addTask('My grocery list', { listId: 'g' });
t.Items = [I('a', 'Rubbing alcohol'), I('b', 'Water'), I('c', 'Bread')];
E.stampLocal(s.replica, s.data, s.clock);

// Another phone, later: renames item a, adds Cheetos at the top. Its file has the newer stamp.
const other = E.clone(s.replica);
other.Device = 'p2';
other.Records['task:' + t.Id].Items = { v: [I('x', 'Cheetos'), I('a', 'Crest toothpaste'), I('b', 'Water'), I('c', 'Bread')], t: s.replica.MaxT + 60000, d: 'p2' };
s.others = { 'iPhone-p2': { etag: '1', replica: other } };

// The old phone, not yet synced, ticks Water at the store.
t.Items = t.Items.map(i => i.Id === 'b' ? { ...i, Done: true } : i);

// What sync() does once the network is back (step 2), without the network.
s.mergeChecklists();
E.stampLocal(s.replica, s.data, s.clock);
for (const o of Object.values(s.others)) E.merge(s.replica, o.replica);
const final = E.materialize(s.replica).tasks.find(x => x.Id === t.Id).Items;
ok('newer items and rename kept, the tick from the old phone kept', titles(final) === 'Cheetos,Crest toothpaste,Water✓,Bread', titles(final));

// The PC then merges the old phone's file: it must end up the same.
const pc = E.clone(other); E.merge(pc, s.replica);
ok('the PC converges on the same list', titles(pc.Records['task:' + t.Id].Items.v) === titles(final));

// Without an edit here, nothing is merged and the newer list simply arrives.
const s2 = new Store(); s2.sync = async () => {};
s2.data = E.materialize(E.clone(s.replica)); s2.replica = E.clone(s.replica);
const before = titles(s2.data.tasks[0].Items); s2.others = s.others; s2.mergeChecklists();
ok('no local edit: data untouched', titles(s2.data.tasks[0].Items) === before);
// Saving keeps only the other devices' eTags (their full files made the saved state too big for Safari's 5 MB).
s.persist();
const saved = JSON.parse(mem.get('pim.state'));
ok('saved state holds no copies of other devices\' files', Object.values(saved.others).every(o => o.replica === undefined) && saved.others['iPhone-p2'].etag === '1');
const s3 = new Store();
ok('reloaded: eTags kept, no replicas', s3.others['iPhone-p2'].etag === '1' && s3.others['iPhone-p2'].replica === undefined);
ok('lastOwn is saved', 'lastOwn' in saved);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
