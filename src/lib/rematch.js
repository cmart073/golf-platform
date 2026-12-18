// FL-18 Rematch from the admin: the same event, teams and players, dated
// today (Central time), with a slug that won't clash with the old one.
export function todayCentral(at = new Date()) {
  return new Date(at.getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);
}

export function rematchDefaults(source, at = new Date()) {
  const date = todayCentral(at);
  const base = String(source?.slug || 'event')
    .replace(/-?\d{4}-\d{2}-\d{2}(-\d+)?$/, '')
    .replace(/-rematch$/, '')
    .slice(0, 60) || 'event';
  const name = String(source?.name || 'Event').replace(/\s*\(rematch [^)]*\)$/, '');
  return { date, slug: `${base}-${date}`, name: `${name} (rematch ${date.slice(5).replace('-', '/')})`.slice(0, 120) };
}
