// node tests/checklist.test.mjs - item-by-item merge of two edits of one checklist (js/checklist.js)
import { merge3 } from '../js/checklist.js';
let pass = 0, fail = 0;
const ok = (name, c, d = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c ? '' : '  ' + d)); };
const I = (Id, Title, Done = false) => ({ Id, Title, Done });
const T = l => l.map(i => i.Title + (i.Done ? '✓' : '')).join(',');
const base = [I('a', 'Rubbing alcohol'), I('b', 'Water'), I('c', 'Blueberries'), I('d', 'Bread'), I('e', 'Milk')];

// Today's case: the phone with the newer list (renames, adds, new order) synced; an older copy then ticks two items.
const remote = [I('a', 'Crest toothpaste'), I('b', 'Water'), I('c', 'Progresso soup'), I('x', 'Cheetos'), I('e', 'Milk'), I('d', 'Bread'), I('y', 'Pizza')];
let m = merge3(base, base.map(i => i.Id === 'b' || i.Id === 'd' ? { ...i, Done: true } : i), remote);
ok('older copy ticking keeps every newer item, rename and the newer order', T(m) === 'Crest toothpaste,Water✓,Progresso soup,Cheetos,Milk,Bread✓,Pizza', T(m));

m = merge3(base, [...base.slice(0, 2), I('n', 'Eggs'), ...base.slice(2)], remote);
ok('an item added on the older copy lands after its neighbour', T(m) === 'Crest toothpaste,Water,Eggs,Progresso soup,Cheetos,Milk,Bread,Pizza', T(m));

m = merge3(base, base.filter(i => i.Id !== 'e'), remote);
ok('an item deleted on the older copy stays deleted', !T(m).includes('Milk') && m.length === 6, T(m));

m = merge3(base, base.map(i => i.Id === 'c' ? { ...i, Title: 'Strawberries' } : i), remote);
ok('a rename on the older copy wins for that item only', T(m) === 'Crest toothpaste,Water,Strawberries,Cheetos,Milk,Bread,Pizza', T(m));

// Only this device reordered; the other only added: this device's order is kept, the other's add is placed after its neighbour.
const remote2 = [...base, I('z', 'Salt')];
m = merge3(base, [base[4], base[0], base[1], base[2], base[3]], remote2);
ok('own reorder kept when the other side only added (its add follows its neighbour)', T(m) === 'Milk,Salt,Rubbing alcohol,Water,Blueberries,Bread', T(m));

m = merge3(base, base, remote);
ok('nothing changed here: result is the remote list', T(m) === T(remote));
ok('ids stay unique', new Set(m.map(i => i.Id)).size === m.length);
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
