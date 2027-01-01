// One event for whoever runs it: loads it, keeps it fresh during play, and
// holds the game settings being edited. The owner's page (EventDetail) and the
// customer's page (EventPage) both use it (FL-100).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { publicOrigin } from '../../area.js';
import { validateSetup } from '../../../functions/_setup_checks.js';

// What to say while the page is behind. stale: { since, why } from useEvent.
export function staleWords(stale) {
  const at = new Date(stale.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return stale.why === 'signal'
    ? { title: 'You have no signal', text: `Players can keep scoring. This is how it stood at ${at}.` }
    : { title: "The latest didn't come in", text: `Something went wrong on our side. This is how it stood at ${at}. It tries again by itself.` };
}

// What to say when a change failed.
export function notSent(e) {
  if (e?.unsure) return e.why === 'signal' ? "That didn't go through, as far as we can see: no signal. Look again when it's back." : "That didn't go through, as far as we can see: something went wrong on our side. Look again in a moment.";
  return e?.fromServer && e.message ? `That didn't go through: ${e.message}` : "That didn't go through. Please try again.";
}

const GONE = [401, 403, 404]; // not signed in, not theirs any more, deleted
const AGAIN_MS = 10_000;

export function useEvent(eventId) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const seen = useRef(0); // when the event last came in
  const [stale, setStale] = useState(null); // the page is behind: { since, why }
  const lost = useRef('signal'); // why the last load that failed did: 'signal' or 'server'
  const asked = useRef(0); // loads started
  const shown = useRef(0); // the newest load that was answered: older ones that come later are dropped
  const [toast, setToast] = useState('');
  const [gameResults, setGameResults] = useState({});
  const [board, setBoard] = useState(null); // the main table as it is now, never the public page's kept copy
  const [blanks, setBlanks] = useState({}); // holes somebody has no score on, for blankWords
  const [tally, setTally] = useState(null); // FL-21 read-only points tally
  const [scoringMode, setScoringMode] = useState('distributed');
  const [scoringModeMeta, setScoringModeMeta] = useState({ inferred: 'distributed', canUseDistributed: true });
  const [enabledGames, setEnabledGames] = useState(['stroke_play']);
  const [jmShowMulligans, setJmShowMulligans] = useState(true);
  const [showSideGamesOnLb, setShowSideGamesOnLb] = useState(true);
  const [skinsCarryover, setSkinsCarryover] = useState(true); // FL-26

  // Settings changed on screen but not saved yet: a refresh leaves them alone.
  const edited = useRef(false);
  const touch = (set) => (v) => { edited.current = true; set(v); };

  const toggleGame = (key, checked) => {
    edited.current = true;
    setEnabledGames((prev) => {
      const current = new Set(prev);
      if (checked) current.add(key);
      else current.delete(key);

      if (key === 'stroke_play' && checked) { current.delete('match_play'); current.delete('stableford'); }
      if (key === 'match_play' && checked) { current.delete('stroke_play'); current.delete('stableford'); }
      if (key === 'jeff_martin' && checked) current.delete('stableford');
      if (key === 'stableford' && checked) { current.delete('stroke_play'); current.delete('match_play'); current.delete('jeff_martin'); }

      if (key === 'bingo_bango_bongo') {
        if (checked) {
          current.add('bingo');
          current.add('bango');
          current.add('bongo');
        } else {
          current.delete('bingo');
          current.delete('bango');
          current.delete('bongo');
        }
      }
      return Array.from(current);
    });
  };

  const hasBBB = ['bingo', 'bango', 'bongo'].every((g) => enabledGames.includes(g));

  const origin = publicOrigin();

  // Answers the event as the server has it now, or null. Something started on
  // an event the page has left loads nothing: it would put that one back.
  const here = useRef(eventId); here.current = eventId;
  const load = useCallback(async () => {
    if (here.current !== eventId) return null;
    const n = ++asked.current;
    try {
      const [d, g] = await Promise.all([api.getEvent(eventId), api.getGameResults(eventId)]);
      if (n < shown.current) return d;
      shown.current = n;
      setData(d); setLoading(false);
      setError(''); setStale(null); seen.current = Date.now();
      setGameResults(g.results || {});
      setBoard(g.board || null); setBlanks({ blanks: g.blanks, pickedUp: g.picked_up, noPlace: g.no_place, sooner: g.sooner });
      setTally(g.tally || null);
      if (edited.current) return d;
      setSkinsCarryover(g.bet_config?.skins_carryover !== false);
      // 1 (or null/undefined for legacy events pre-migration) → visible; 0 → hidden
      setJmShowMulligans(d.event.jm_show_mulligans === 0 ? false : true);
      setShowSideGamesOnLb(d.event.leaderboard_show_side_games === 0 ? false : true);
      setScoringMode(
        d.event.scoring_mode
          || (d.event.event_type === 'weekly_match' ? 'single' : 'distributed'),
      );
      try {
        const parsed = JSON.parse(d.event.enabled_games_json || '["stroke_play"]');
        setEnabledGames(Array.isArray(parsed) && parsed.length > 0 ? parsed : ['stroke_play']);
      } catch {
        setEnabledGames(['stroke_play']);
      }
      return d;
    } catch (e) {
      lost.current = e.fromServer || e.status >= 500 ? 'server' : 'signal';
      if (n < shown.current) return null;
      shown.current = n; setLoading(false);
      // A refresh that fails keeps what's on screen, and says so. Not when the
      // server says this event is no longer for this person.
      if (seen.current && !(e.fromServer && GONE.includes(e.status))) setStale({ since: seen.current, why: lost.current });
      else { seen.current = 0; setData(null); setStale(null); setError(e.message); }
      return null;
    }
  }, [eventId]);

  // Make a change (f). If its answer got lost on the way, look whether it went
  // in: went(event) says so. Throws what notSent() can put in words.
  const sure = useCallback(async (f, went) => {
    try { return await f(); } catch (e) {
      if (e.fromServer) throw e;
      const d = await load();
      if (d && went(d)) return null;
      throw Object.assign(new Error('no answer'), { unsure: !d, why: lost.current });
    }
  }, [load]);

  // Why nothing was changed, when load() answered null.
  const notIn = () => (lost.current === 'server' ? "That didn't go through: something went wrong on our side." : "That didn't go through: no signal.");

  // Another event on the same page (the next day, a copy): start clean.
  useEffect(() => {
    seen.current = 0; edited.current = false; shown.current = asked.current + 1;
    setData(null); setLoading(true); setError(''); setStale(null);
    load();
  }, [load]);

  // Auto-refresh when live, and until a page that is behind has caught up.
  const every = !data ? 0 : stale ? AGAIN_MS : data.event.status === 'live' ? 15000 : 0;
  useEffect(() => {
    if (!every) return undefined;
    const interval = setInterval(() => { if (!document.hidden) load(); }, every);
    return () => clearInterval(interval);
  }, [data, every, load]);

  const toastTimer = useRef(null);
  const showToast = (msg) => { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 3500); };

  const saveGameSettings = async () => {
    try {
      await api.updateGameSettings(eventId, {
        // event_type stays in sync with scoring_mode for V1 read paths.
        event_type: scoringMode === 'single' ? 'weekly_match' : 'tournament',
        enabled_games: enabledGames,
        jm_show_mulligans: jmShowMulligans,
        leaderboard_show_side_games: showSideGamesOnLb,
        skins_carryover: skinsCarryover,
        scoring_mode: scoringMode,
      });
      edited.current = false;
      showToast('Game settings saved');
      load();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  // Fetch the inferred scoring mode + capability flag whenever the format
  // mix changes so the toggle can disable Distributed when it's not
  // supported (e.g. wolf).
  useEffect(() => {
    if (enabledGames.length === 0) return;
    api.getFormats(enabledGames).then((res) => {
      setScoringModeMeta({
        inferred: res.inferred_scoring_mode || 'distributed',
        canUseDistributed: res.can_use_distributed !== false,
      });
      // Auto-snap if the current mode is no longer valid for the new mix.
      if (res.can_use_distributed === false && scoringMode === 'distributed') {
        setScoringMode('single');
      }
    }).catch(() => {});
  }, [enabledGames.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    data, loading, error, stale, toast, showToast, load, sure, notIn, origin, gameResults, board, blanks, tally, enabledGames,
    settings: {
      scoringMode, setScoringMode: touch(setScoringMode), scoringModeMeta,
      enabledGames, toggleGame, hasBBB,
      jmShowMulligans, setJmShowMulligans: touch(setJmShowMulligans),
      showSideGamesOnLb, setShowSideGamesOnLb: touch(setShowSideGamesOnLb),
      skinsCarryover, setSkinsCarryover: touch(setSkinsCarryover),
      saveGameSettings,
    },
    dropEdits: () => { edited.current = false; load(); },
  };
}

// What the page works out from the event.
export function readEvent(data, { origin, enabledGames }) {
  const { event, holes, teams, sponsors, org, plan } = data;
  const playerLimit = plan?.players ?? null;
  const playerCount = data.player_count ?? 0;
  const totalPar = holes.reduce((sum, h) => sum + h.par, 0);
  const lbVisible = event.leaderboard_visible === 1 || event.leaderboard_visible === true;
  const publicBase = org ? `${origin}/o/${org.slug}/e/${event.slug}` : null;

  const teamsSubmitted = teams.filter(t => t.locked_at).length;
  // Go-live checklist: the same checks the setup wizard runs.
  const readiness = validateSetup({
    name: event.name,
    slug: event.slug,
    holes: event.holes,
    courseId: event.course_id || 'set',
    pars: Object.fromEntries(holes.map((h) => [h.hole_number, h.par])),
    parsConfirmed: false,
    hcpIndex: Object.fromEntries(holes.map((h) => [h.hole_number, h.hcp_index ?? ''])),
    games: enabledGames,
    scoringMode: event.scoring_mode,
    teamSize: event.team_size || 4,
    useHandicaps: !!event.use_handicaps,
    startType: event.start_type || (event.shotgun_start ? 'shotgun' : 'standard'),
    firstTeeTime: '08:00',
    roster: teams.map((t) => ({ team_name: t.team_name, players: t.players || [], handicap_strokes: t.handicap_strokes })),
  });
  const readyErrors = readiness.errors.filter((e) => e.step !== 'basics' || /par|handicap/i.test(e.message));
  if (teams.length === 0) readyErrors.unshift({ step: 'roster', message: 'No teams yet. Add teams before you open scoring.' });
  const teamsWithAllHoles = teams.filter(t => Object.keys(t.scores || {}).length === holes.length).length;

  return { event, holes, teams, sponsors, org, plan, playerLimit, playerCount, totalPar, lbVisible, publicBase, teamsSubmitted, readiness, readyErrors, teamsWithAllHoles };
}
