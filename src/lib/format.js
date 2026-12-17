// Small display formatters shared by the public pages. Plain JS so they can
// be unit-tested in Node.

// Strokes to par: 0 -> "E", 3 -> "+3", -2 -> "-2", missing -> "—".
export function fmtToPar(v) {
  if (v == null) return '—';
  if (v === 0) return 'E';
  return v > 0 ? `+${v}` : `${v}`;
}
