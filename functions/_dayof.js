// FL-22 "Before you tee off": pure helpers shared by the score context
// routes and the browser (DayOfCard builds the calendar file on the phone;
// nothing is sent or stored).

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// "HH:MM" (24h) or null. Accepts "8:10" and pads it.
export function cleanTime(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const padded = /^\d:\d\d$/.test(s) ? `0${s}` : s;
  return TIME_RE.test(padded) ? padded : undefined; // undefined = bad input
}

export function cleanDate(v) {
  if (v == null) return null;
  const m = DATE_RE.exec(String(v).trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// "08:10" -> "8:10 AM"
export function timeLabel(hhmm) {
  const t = cleanTime(hhmm);
  if (!t) return null;
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

// "2026-12-20" -> "Sat Dec 20"
export function dateLabel(ymd) {
  const d = cleanDate(ymd);
  if (!d) return null;
  const dt = new Date(`${d}T12:00:00Z`);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${days[dt.getUTCDay()]} ${months[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

// The time this team (or group) starts, and how to say it.
export function startInfo(event = {}, team = null) {
  const teamTime = team ? cleanTime(team.tee_time) : null;
  const eventTime = cleanTime(event.start_time) || null;
  const shotgun = event.start_type === 'shotgun' || event.shotgun_start === 1 || event.shotgun_start === true;
  if (event.start_type === 'tee_times' && teamTime) {
    return { time: teamTime, label: `Tee time ${timeLabel(teamTime)}` };
  }
  if (shotgun && team) {
    const hole = Number(team.starting_hole) || 1;
    return { time: eventTime, label: `Shotgun start, hole ${hole}${eventTime ? ` at ${timeLabel(eventTime)}` : ''}` };
  }
  if (eventTime) return { time: eventTime, label: `Tee time ${timeLabel(eventTime)}` };
  return { time: null, label: 'First tee' };
}

// The day_of block the score context routes send. Only what this link can
// already see: its own team's people (outings) or the group's players.
export function dayOf(event = {}, { team = null, course = null, people = [] } = {}) {
  const start = startInfo(event, team);
  const date = cleanDate(event.date);
  return {
    date,
    date_label: dateLabel(date),
    time: start.time,
    time_label: timeLabel(start.time),
    start_label: start.label,
    course: course ? String(course).slice(0, 120) : null,
    people: (Array.isArray(people) ? people : []).map((p) => String(p ?? '').trim()).filter(Boolean).slice(0, 40),
    holes: Number(event.holes) === 9 ? 9 : 18,
    event_time: cleanTime(event.start_time) || null,
  };
}

// iCalendar text escaping (RFC 5545 3.3.11).
export function icsEscape(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

// Fold lines at 75 octets (approximated by characters for safety at 73).
function fold(line) {
  const out = [];
  let s = line;
  while (s.length > 73) { out.push(s.slice(0, 73)); s = ` ${s.slice(73)}`; }
  out.push(s);
  return out.join('\r\n');
}

const pad = (n) => String(n).padStart(2, '0');
function stamp(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
function randomUid() {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return `${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}@fairwayslive.com`;
}

// A calendar file for the round. Floating local time (the phone's zone);
// all-day when there's no time. null when there's no valid date.
export function icsFor({ name, course, date, time, holes = 18, url = '' } = {}, now = new Date()) {
  const d = cleanDate(date);
  if (!d) return null;
  const ymd = d.replace(/-/g, '');
  const t = cleanTime(time) || null;
  let startLine; let endLine;
  if (t) {
    const [h, m] = t.split(':').map(Number);
    const mins = Number(holes) === 9 ? 150 : 270;
    const start = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), h, m));
    const end = new Date(start.getTime() + mins * 60000);
    const local = (x) => `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}00`;
    startLine = `DTSTART:${local(start)}`;
    endLine = `DTEND:${local(end)}`;
  } else {
    const next = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 1));
    startLine = `DTSTART;VALUE=DATE:${ymd}`;
    endLine = `DTEND;VALUE=DATE:${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}`;
  }
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Fairways Live//Day of//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${randomUid()}`,
    `DTSTAMP:${stamp(now)}`,
    startLine,
    endLine,
    `SUMMARY:${icsEscape(String(name || 'Golf round').slice(0, 200))}`,
  ];
  if (course) lines.push(`LOCATION:${icsEscape(String(course).slice(0, 200))}`);
  if (url) lines.push(`DESCRIPTION:${icsEscape(`Scoring link: ${String(url).slice(0, 500)}`)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
