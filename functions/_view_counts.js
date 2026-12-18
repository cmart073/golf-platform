// Page-open counts for the sponsor exposure report (FL-32). Pure helpers,
// free of D1, so they can be unit-tested in plain Node.
//
// What is counted: opens of the public leaderboard, TV mode and team
// scoring screens, once per device per page per hour (the once-an-hour
// check lives on the phone; see src/lib/viewBeacon.js). Only a number per
// event, day and page is stored: no IP, device id, team or browser.

export const PAGES = ['scoring', 'leaderboard', 'tv'];

export const PAGE_LABEL = {
  scoring: 'Team scoring screen',
  leaderboard: 'Public leaderboard',
  tv: 'TV mode',
};

// Only events that are being played or are finished count.
export const COUNTED_STATUSES = ['live', 'completed'];

export function cleanPage(value) {
  return typeof value === 'string' && PAGES.includes(value) ? value : null;
}

// 'YYYY-MM-DD' in UTC.
export function utcDay(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 10);
}

function emptyCounts() {
  return { scoring: 0, leaderboard: 0, tv: 0, all: 0 };
}

// rows: [{ day, page, n }]; sponsors: sponsor rows of the event.
// Returns { totals, byDay, perSponsor }.
// Where each sponsor shows (matches the pages today):
//   every sponsor: leaderboard sponsor strip and TV banner
//   a hole sponsor: also the team scoring screen, when a team is on that hole
export function summarize(rows, sponsors) {
  const totals = emptyCounts();
  const days = {};
  for (const r of rows || []) {
    const page = cleanPage(r?.page);
    const n = Math.max(0, Math.floor(Number(r?.n) || 0));
    if (!page || !n || typeof r.day !== 'string') continue;
    totals[page] += n;
    totals.all += n;
    if (!days[r.day]) days[r.day] = { day: r.day, ...emptyCounts() };
    days[r.day][page] += n;
    days[r.day].all += n;
  }
  const byDay = Object.values(days).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  const perSponsor = (sponsors || []).map((s) => {
    const hole = Number.isInteger(s?.hole_number) ? s.hole_number : null;
    const shown = [
      { page: 'leaderboard', label: PAGE_LABEL.leaderboard, opens: totals.leaderboard },
      { page: 'tv', label: PAGE_LABEL.tv, opens: totals.tv },
    ];
    if (hole != null) {
      shown.push({
        page: 'scoring',
        label: PAGE_LABEL.scoring,
        opens: totals.scoring,
        note: `Your logo shows when a team reaches hole ${hole}.`,
      });
    }
    return {
      id: s.id,
      name: s.name || null,
      logo_url: s.logo_url || null,
      hole_number: hole,
      shown,
      opens: shown.reduce((sum, x) => sum + x.opens, 0),
    };
  });

  return { totals, byDay, perSponsor };
}
