// Small display formatters shared by the public pages. Plain JS so they can
// be unit-tested in Node.

// Strokes to par: 0 -> "E", 3 -> "+3", -2 -> "-2", missing -> "—".
export function fmtToPar(v) {
  if (v == null) return '—';
  if (v === 0) return 'E';
  return v > 0 ? `+${v}` : `${v}`;
}

// Match play standings are holes won, with a halved hole counting half, so
// 9.5 means nine holes and a half (FL-63). Never "pts", which reads like a
// stroke or Stableford score.
export function matchPlayText(points) {
  const n = Number(points);
  return `${Number.isFinite(n) ? n : 0} hole${n === 1 ? '' : 's'} won`;
}
