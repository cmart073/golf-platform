// FL-93: a thumb that taps twice means one tap. If the first tap closed a
// panel or moved the page, something else is now under the thumb, and the
// second tap would press that: a score for another player. So a second tap on
// the same spot of the glass, right after the first, only counts if it lands
// on the same thing. With a mouse, the browser itself says what is a double
// click (count), so two quick clicks of their own both count.
const SOON_MS = 500;
const NEAR_PX = 30;

// Tapping a label also clicks the box it belongs to: that is one thing.
const thing = (el) => el?.closest?.('label')?.control || el?.closest?.('button, a, input, select, textarea, [role="dialog"], td, th') || el;

export function slip(before, now) {
  if (!before || now.by !== before.by) return false;
  return (now.by === 'mouse' ? now.count > 1 : now.at - before.at < SOON_MS) && Math.hypot(now.x - before.x, now.y - before.y) < NEAR_PX && now.on !== before.on;
}

// Kept from page to page: the first tap may have opened the next page, and the
// second lands on whatever is there.
let before = null;

// Watches a whole page. Answers a function that stops it.
export function guardDoubleTaps(doc = document) {
  const onClick = (e) => {
    if (!e.isTrusted || !e.detail) return; // a keyboard or a script, not a thumb
    const now = { x: e.clientX, y: e.clientY, at: e.timeStamp, on: thing(e.target), by: e.pointerType, count: e.detail }; // by: touch, pen or mouse
    const ignore = slip(before, now);
    // A third tap still belongs to the first.
    before = ignore ? { ...before, at: now.at } : now;
    if (ignore) { e.preventDefault(); e.stopPropagation(); }
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
