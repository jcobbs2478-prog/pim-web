// Drag to reorder, for touch and mouse (Pointer Events; iOS Safari has no HTML drag and drop on iPhone).
// Press the grip (⋮⋮) of a row and move: the row follows the finger, the others slide out of the way, and the list
// scrolls when the finger is near the top or bottom edge. On release, onDrop(from, to) gets the old and new index.
// While a drag is on, `dragging` is true so the page does not redraw the list from under the finger.

export let dragging = false;

function scrollerOf(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement;
}

/** Makes the rows (matched by rowSelector) inside container draggable by their grip (gripSelector). */
export function sortable(container, rowSelector, gripSelector, onDrop) {
  container.addEventListener('click', e => { if (e.target.closest(gripSelector)) { e.preventDefault(); e.stopPropagation(); } }, true);
  container.addEventListener('pointerdown', e => {
    const grip = e.target.closest(gripSelector);
    if (!grip || !container.contains(grip) || e.button > 0) return;
    const row = grip.closest(rowSelector);
    const rows = [...container.querySelectorAll(rowSelector)];
    const from = rows.indexOf(row);
    if (from < 0 || rows.length < 2) return;
    e.preventDefault(); e.stopPropagation();
    const scroller = scrollerOf(row);
    const rects = rows.map(r => r.getBoundingClientRect());
    const h = rects[from].height + (rows[from + 1] ? rects[from + 1].top - rects[from].bottom : 0);
    const startY = e.clientY, scroll0 = scroller.scrollTop;
    let lastY = e.clientY, to = from;
    dragging = true;
    row.classList.add('dragging');
    for (const r of rows) if (r !== row) r.classList.add('shifting');
    try { grip.setPointerCapture(e.pointerId); } catch { /* old browsers */ }

    const update = () => {
      const dy = lastY - startY + (scroller.scrollTop - scroll0);
      row.style.transform = `translateY(${dy}px)`;
      const mid = rects[from].top + rects[from].height / 2 + dy;
      to = from;
      rows.forEach((_, i) => {
        const m = rects[i].top + rects[i].height / 2;
        if (i < from && mid < m) to = Math.min(to, i);
        if (i > from && mid > m) to = Math.max(to, i);
      });
      rows.forEach((r, i) => {
        if (i === from) return;
        const s = from < to && i > from && i <= to ? -h : from > to && i < from && i >= to ? h : 0;
        r.style.transform = s ? `translateY(${s}px)` : '';
      });
    };
    const box = () => scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
    const tick = setInterval(() => {             // scroll at the edges while held there
      const b = box(), zone = 56;
      const step = lastY < b.top + zone ? -Math.max(4, (b.top + zone - lastY) / 3) : lastY > b.bottom - zone ? Math.max(4, (lastY - (b.bottom - zone)) / 3) : 0;
      if (step) { scroller.scrollTop += step; update(); }
    }, 30);
    const move = ev => { lastY = ev.clientY; update(); ev.preventDefault(); };
    const end = () => {
      clearInterval(tick);
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      for (const r of rows) { r.style.transform = ''; r.classList.remove('dragging', 'shifting'); }
      dragging = false;
      if (to !== from) onDrop(from, to);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  });
}

/** The array with the item at `from` moved to `to` (indexes as onDrop reports them). */
export function moved(arr, from, to) {
  const a = [...arr];
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
}
