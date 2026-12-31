// Just enough of React to run one of the site's hooks in node, without a
// page: state, refs and effects of a single component (idea: Review Guy).
let slots = []; let i = 0; let run = null; let out; let queued = false; let effects = [];
const same = (a, b) => a && b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
export const useState = (v) => {
  const k = i++; if (!(k in slots)) slots[k] = { v: typeof v === 'function' ? v() : v };
  const s = slots[k];
  s.set ||= (n) => { const x = typeof n === 'function' ? n(s.v) : n; if (Object.is(x, s.v)) return; s.v = x; if (!queued) { queued = true; queueMicrotask(render); } };
  return [s.v, s.set];
};
export const useRef = (v) => { const k = i++; return (slots[k] ||= { current: v }); };
export const useMemo = (f, d) => { const k = i++; if (!slots[k] || !same(slots[k].d, d)) slots[k] = { d, v: f() }; return slots[k].v; };
export const useCallback = (f, d) => useMemo(() => f, d);
export const useEffect = (f, d) => { const k = i++; const s = (slots[k] ||= {}); if (!d || !same(s.d, d)) { s.d = d; effects.push(() => { s.off?.(); s.off = f(); }); } };
function render() { queued = false; i = 0; out = run(); const e = effects; effects = []; e.forEach((x) => x()); }
// mount(() => useThing(1)): .now is what it answers; .again(f) calls it with something else.
export const mount = (f) => { slots = []; run = f; render(); return { get now() { return out; }, again: (g) => { run = g; render(); } }; };
export default { useState, useRef, useMemo, useCallback, useEffect };
