// Merging two edits of one checklist, item by item (2026-12-29).
//
// Sync keeps a task's checklist as ONE field (Items), and the newer stamp wins. So when a copy that is behind (a
// phone at the store with no signal, or with its sign-in run out) ticks one item, its whole older list would replace a
// newer list from another device, dropping the items added there. Before this device stamps its own edit, it now
// merges: what it changed since its last sync (base -> local) is applied on top of the newer list (remote).

const byId = list => new Map(list.map(i => [i.Id, i]));
const same = (a, b) => a.Title === b.Title && !!a.Done === !!b.Done;

/** True when the ids both lists share appear in the same order in both. */
function sameOrder(a, b) {
  const inB = new Set(b.map(i => i.Id)), inA = new Set(a.map(i => i.Id));
  const x = a.filter(i => inB.has(i.Id)).map(i => i.Id), y = b.filter(i => inA.has(i.Id)).map(i => i.Id);
  return x.length === y.length && x.every((id, k) => id === y[k]);
}

/**
 * base: the checklist as this device last synced it. local: as it is here now. remote: the newer one from another device.
 * Returns the merged checklist: remote's items and order, plus this device's adds, deletes, ticks and renames.
 * If only this device reordered (remote kept base's order), this device's order is kept instead.
 */
export function merge3(base, local, remote) {
  base = base || []; local = local || []; remote = remote || [];
  const B = byId(base), L = byId(local), R = byId(remote);
  const deleted = new Set(base.filter(i => !L.has(i.Id)).map(i => i.Id));
  const item = id => {
    const r = R.get(id), l = L.get(id), b = B.get(id);
    if (!r) return { ...l };                                   // added here
    if (!l || !b || same(l, b)) return { ...r };               // not changed here
    return { ...r, ...(l.Title !== b.Title ? { Title: l.Title } : {}), ...(!!l.Done !== !!b.Done ? { Done: l.Done } : {}) };
  };
  const keep = new Set([...remote.map(i => i.Id), ...local.filter(i => !B.has(i.Id) && !R.has(i.Id)).map(i => i.Id)]);
  for (const id of deleted) keep.delete(id);

  const localFirst = sameOrder(base, remote) && !sameOrder(base, local);
  const primary = (localFirst ? local : remote).filter(i => keep.has(i.Id)).map(i => i.Id);
  const other = localFirst ? remote : local;
  const out = [...primary];
  // Items only the other side has go right after the item that comes before them on that side.
  for (let k = 0; k < other.length; k++) {
    const id = other[k].Id;
    if (!keep.has(id) || out.includes(id)) continue;
    let at = 0;
    for (let p = k - 1; p >= 0; p--) { const q = out.indexOf(other[p].Id); if (q >= 0) { at = q + 1; break; } }
    out.splice(at, 0, id);
  }
  return out.map(item);
}
