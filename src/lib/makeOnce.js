// Makes something new, once. A press whose answer got lost may still have gone
// in, and also a moment after the page looked (a phone moving from wifi to
// mobile). So after a lost answer the page never says "nothing happened", and
// the same press again looks before it makes a second one.
//
// memo: an object the page keeps between presses. key: what is being made.
// before(): what's there now, before the first try. list(): the same, looked
// up. mine(row): is this new row the one? make(again): makes it; again is true
// after a lost answer.
// Answers what was made or found. Throws { unsure } when that can't be told.
const unsure = () => Object.assign(new Error("We can't tell if that went in: no signal. Look again when it's back. It won't be made twice."), { unsure: true });

export async function makeOnce(memo, key, { before, list, mine = () => true, make }) {
  const find = async () => {
    let rows; try { rows = await list(); } catch (e) { throw e.fromServer ? e : unsure(); }
    return rows.find((r) => !memo.had.has(r.id) && mine(r));
  };
  const again = memo.key === key;
  if (again) {
    const there = await find();
    if (there) { memo.key = null; return there; }
  } else {
    let rows; try { rows = await before(); } catch (e) { throw e.fromServer ? e : new Error('No signal. Nothing was sent. Try again in a moment.'); }
    memo.had = new Set(rows.map((r) => r.id)); memo.key = key;
  }
  try { const made = await make(again); memo.key = null; return made; } catch (e) {
    if (e.fromServer) { memo.key = null; throw e; }
    const there = await find();
    if (!there) throw unsure();
    memo.key = null; return there;
  }
}
