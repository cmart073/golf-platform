import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import PresetStep from './wizard/PresetStep';
import SetupStep from './wizard/SetupStep';
import FormatStep from './wizard/FormatStep';
import RosterStep, { buildRoster } from './wizard/RosterStep';
import { planInfo, countPlayers, playersNote, formatReasons, outingNote, OUTING_PRESETS } from '../../functions/_plan_limits.js';
import ReviewStep from './wizard/ReviewStep';
import AgreeLine from '../components/AgreeLine.jsx';
import PlanLimitNote from '../components/PlanLimitNote.jsx';
import '../styles/wizard-v3.css';
import { getPreset } from '../../functions/_game_guide.js';
import { validateSetup } from '../../functions/_setup_checks.js';

// V3 setup wizard. Five steps with Back / Next:
//   0 Type → 1 Event & course → 2 Games → 3 Players & start → 4 Review
// Picking a type fills in sensible defaults. Each step's Next is blocked
// by that step's errors from validateSetup (the same checks the review
// step lists), so a broken event can't be created.

const STEPS = ['Type', 'Event & course', 'Games', 'Players & start', 'Review'];
const STEP_KEYS = { 1: ['basics'], 2: ['games'], 3: ['roster', 'start'] };

function nextSaturdayISO() {
  const d = new Date();
  const add = (6 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + add);
  return d.toISOString().slice(0, 10);
}
function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function EventWizard() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const topRef = useRef(null);

  const [orgs, setOrgs] = useState([]);
  const [owner, setOwner] = useState(false);
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [data, setData] = useState({
    orgId: params.get('org') || '',
    orgName: '',
    preset: '',
    rules_key: '',
    courseId: '',
    courseName: '',
    coursePars: null,
    courseHcp: null,
    parsConfirmed: false,
    parsDirty: false,
    name: '',
    slug: '',
    slugEdited: false,
    date: nextSaturdayISO(),
    holes: 18,
    leaderboard_visible: true,
    enabled_games: ['stroke_play'],
    scoring_mode: 'distributed',
    team_size: 4,
    use_handicaps: false,
    skins_carryover: true, // FL-26
    balls_counted: null,
    start_type: 'standard',
    first_tee_time: '08:00',
    tee_interval: 10,
    teamsRaw: '',
    go_live: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [limitError, setLimitError] = useState(null); // FL-56
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.getOrgs().then((rows) => {
      setOrgs(rows);
      setData((d) => {
        if (d.orgId) {
          const found = rows.find((o) => o.id === d.orgId);
          return found ? { ...d, orgName: found.name } : d;
        }
        return rows.length >= 1 ? { ...d, orgId: rows[0].id, orgName: rows[0].name } : d;
      });
    }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => { api.getMe().then((m) => setOwner(!!m?.owner)).catch(() => {}); }, []);

  useEffect(() => { topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setShowErrors(false); }, [step]);

  const roster = useMemo(() => buildRoster(data), [data]);
  // The organization's plan caps players per event on group plans.
  const plan = planInfo(orgs.find((o) => o.id === data.orgId)?.group_plan);
  const rosterPlayers = countPlayers(roster.map((r) => ({
    team_name: r.team_name, players_json: r.players?.length ? JSON.stringify(r.players) : null,
  })));
  const overPlan = plan.players != null && rosterPlayers > plan.players;
  const baseChecks = useMemo(() => validateSetup({
    name: data.name,
    slug: data.slug,
    date: data.date,
    today: todayISO(),
    holes: data.holes,
    courseId: data.courseId,
    pars: data.coursePars,
    parsConfirmed: data.parsConfirmed,
    hcpIndex: data.courseHcp,
    games: data.enabled_games,
    scoringMode: data.scoring_mode,
    teamSize: data.team_size,
    ballsCounted: data.balls_counted,
    useHandicaps: data.use_handicaps,
    startType: data.start_type,
    firstTeeTime: data.first_tee_time,
    roster,
  }), [data, roster]);
  // FL-57: outing formats need an outing plan. The server is the gate;
  // this shows the reason on the right step before Create.
  const formatGate = !owner && formatReasons(plan, {
    format_preset: data.preset, team_size: data.team_size, start_type: data.start_type, games: data.enabled_games,
  }).length > 0;
  const checks = useMemo(() => {
    if (formatGate) {
      const gated = { ...baseChecks, errors: [...baseChecks.errors, { step: 'roster', message: outingNote(plan) }] };
      if (!overPlan) return gated;
      return { ...gated, errors: [...gated.errors, { step: 'roster', message: `${rosterPlayers} players. ${playersNote(plan)}` }] };
    }
    if (!overPlan) return baseChecks;
    const note = { step: 'roster', message: `${rosterPlayers} players. ${playersNote(plan)}` };
    return owner
      ? { ...baseChecks, warnings: [...baseChecks.warnings, { ...note, message: `${rosterPlayers} players is over the ${plan.name} limit of ${plan.players}. You can go past it as the owner.` }] }
      : { ...baseChecks, errors: [...baseChecks.errors, note] };
  }, [baseChecks, overPlan, owner, rosterPlayers, plan.name, plan.players, formatGate]); // eslint-disable-line react-hooks/exhaustive-deps

  const preset = getPreset(data.preset);
  const stepErrors = (s) => checks.errors.filter((e) => (STEP_KEYS[s] || []).includes(e.step));
  const stepWarnings = (s) => checks.warnings.filter((e) => (STEP_KEYS[s] || []).includes(e.step));

  // FL-57: on group plans the outing presets are shown with an "Outing plan"
  // chip; tapping one explains instead of moving on. Owner is never blocked.
  const [presetLimit, setPresetLimit] = useState(null);
  const presetLocked = (p) => !owner && plan.group && OUTING_PRESETS.includes(p.id);
  const pickPreset = (p) => {
    if (presetLocked(p)) {
      setPresetLimit({ message: outingNote(plan), bookPlan: 'outing', groupPlan: true, planLimit: true });
      return;
    }
    setPresetLimit(null);
    // "Build your own" defaults to teams of 4; group plans cap teams at 2.
    const groupCap = plan.group && (p.team_size || 0) > 2 && p.id !== 'jeff_martin' ? 2 : null;
    setData((d) => ({
      ...d,
      preset: p.id,
      rules_key: p.rules_key || '',
      enabled_games: p.games?.length ? [...p.games] : d.enabled_games,
      scoring_mode: p.scoring_mode || d.scoring_mode,
      team_size: groupCap || p.team_size || d.team_size,
      balls_counted: p.balls_counted || null,
      use_handicaps: !!p.use_handicaps,
      start_type: p.start_type || 'standard',
      date: p.group === 'friends' ? todayISO() : d.date,
    }));
    setStep(1);
  };

  // Save scorecard changes to the course so the event copies the right
  // pars, and so the next event at this course starts with them.
  const saveCourseIfNeeded = async () => {
    if (!data.courseId || !data.coursePars) return;
    if (data.parsDirty) {
      const holes = Array.from({ length: data.holes }, (_, i) => i + 1).map((h) => ({
        hole_number: h,
        par: Number(data.coursePars[h]) || 4,
        hcp_index: data.courseHcp?.[h] === '' || data.courseHcp?.[h] == null ? null : Number(data.courseHcp[h]),
        ...(data.courseYards ? { yardage: data.courseYards[h] ?? null } : {}),
      }));
      await api.patchCourse(data.courseId, { holes, ...(data.courseMeta || {}) });
      setData((d) => ({ ...d, parsDirty: false, parsChecked: true }));
    } else if (data.parsConfirmed && !data.parsChecked) {
      await api.patchCourse(data.courseId, { par_checked: true });
      setData((d) => ({ ...d, parsChecked: true }));
    }
  };

  const goNext = async () => {
    setError('');
    if (stepErrors(step).length > 0) { setShowErrors(true); return; }
    if (step === 1) {
      try { setBusy(true); await saveCourseIfNeeded(); } catch (e) { setError(e.message); return; } finally { setBusy(false); }
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const goBack = () => setStep((s) => Math.max(0, s - 1));
  const jump = (s) => { if (s >= 0 && s < STEPS.length) setStep(s); };

  const handleCreate = async () => {
    if (checks.errors.length > 0 || busy) return;
    setBusy(true);
    setError('');
    setLimitError(null);
    let event = null;
    try {
      await saveCourseIfNeeded();
      event = await api.createEvent(data.orgId, {
        name: data.name.trim(),
        slug: data.slug,
        date: data.date || undefined,
        holes: data.holes,
        course_id: data.courseId,
        leaderboard_visible: data.leaderboard_visible,
        enabled_games: data.enabled_games,
        scoring_mode: data.scoring_mode,
        format_preset: data.preset || undefined,
        team_size: data.team_size,
        balls_counted: data.balls_counted && data.team_size > 1 ? data.balls_counted : undefined,
        use_handicaps: data.use_handicaps,
        start_type: data.start_type,
        skins_carryover: data.skins_carryover !== false,
        season_id: data.season_id || undefined, // FL-51
      });
      let imported = 0;
      if (roster.length > 0) {
        const res = await api.importTeams(event.id, roster.map((r) => ({
          team_name: r.team_name,
          players: r.players,
          handicap_strokes: data.use_handicaps ? Number(r.handicap_strokes) || 0 : 0,
          flight: r.flight || null,
          starting_hole: r.starting_hole || 1,
          tee_time: r.tee_time || null,
        })));
        imported = res.count;
      }
      let status = 'draft';
      if (data.go_live) {
        await api.updateStatus(event.id, 'live');
        status = 'live';
      }
      setResult({ event, imported, status });
    } catch (e) {
      if (event) {
        // The event exists; send them to it rather than creating a second one.
        setResult({ event, imported: 0, status: 'draft', partialError: e.message, limit: e.planLimit ? e : null });
      } else if (e.planLimit) {
        setLimitError(e);
      } else {
        setError(e.message);
      }
    } finally { setBusy(false); }
  };

  if (result) {
    const { event, imported, status, partialError, limit } = result;
    const word = data.team_size === 1 ? 'player' : 'team';
    return (
      <div className="page-shell wiz-shell">
        <div className="wiz-success">
          <div className="wiz-success-emoji">{status === 'live' ? '⛳' : '📝'}</div>
          <h1>{event.name} is {status === 'live' ? 'open for scoring' : 'saved as a draft'}</h1>
          <p className="wiz-success-meta">
            {imported} {word}{imported !== 1 ? 's' : ''} added.
            {status === 'live'
              ? ' Score links work now.'
              : ' Score links start to work when you open scoring from the event page.'}
          </p>
          {partialError && !limit && <div className="wiz-issues err">The event was created, but this step failed: {partialError}. Finish it from the event page.</div>}
          {limit && <PlanLimitNote error={limit} orgId={data.orgId || null} orgName={data.orgName || ''} />}
          <div className="wiz-success-actions">
            <Link to={`/admin/event/${event.id}`} className="btn btn-primary">Open event page →</Link>
            <Link to={`/admin/event/${event.id}/qr-pack`} className="btn btn-secondary">🖨 QR codes</Link>
            {event.scorer_token && (
              <a className="btn btn-secondary" href={`/match/${event.scorer_token}`} target="_blank" rel="noopener">📱 Scorer link</a>
            )}
            <button className="btn btn-secondary" onClick={() => navigate(`/admin/org/${data.orgId}`)}>← Back to organization</button>
          </div>
        </div>
      </div>
    );
  }

  const errs = step > 0 && step < 4 ? stepErrors(step) : [];
  const warns = step > 0 && step < 4 ? stepWarnings(step) : [];
  const isLast = step === STEPS.length - 1;

  return (
    <div className="page-shell wiz-shell" ref={topRef}>
      <div className="breadcrumb">
        <Link to="/admin">Admin</Link>
        {data.orgId && <> / <Link to={`/admin/org/${data.orgId}`}>{data.orgName || 'Organization'}</Link></>}
        {' / New event'}
      </div>
      <h1 className="wiz-title">Set up an event</h1>

      <ol className="wiz-stepper" aria-label="Setup steps">
        {STEPS.map((label, i) => (
          <li key={label} className={`${i === step ? 'current' : ''} ${i < step ? 'done' : ''}`}>
            <button type="button" onClick={() => i < step && setStep(i)} disabled={i > step} aria-current={i === step ? 'step' : undefined}>
              <span className="wiz-stepper-num">{i < step ? '✓' : i + 1}</span>
              <span className="wiz-stepper-label">{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && <PresetStep selected={data.preset} onPick={pickPreset} isLocked={presetLocked} limit={presetLimit} showPrivate={owner} />}
      {step === 1 && <SetupStep data={data} setData={setData} orgs={orgs} />}
      {step === 2 && <FormatStep data={data} setData={setData} showPrivate={owner} />}
      {step === 3 && <RosterStep data={data} setData={setData} plan={plan} players={rosterPlayers} owner={owner} />}
      {step === 4 && <ReviewStep data={data} setData={setData} roster={roster} checks={checks} preset={preset} onJump={jump} />}

      {showErrors && errs.length > 0 && (
        <div className="wiz-issues err" role="alert">
          <strong>Fix these to continue</strong>
          <ul>{errs.map((e, i) => <li key={i}>{e.message}</li>)}</ul>
        </div>
      )}
      {warns.length > 0 && (
        <div className="wiz-issues warn">
          <ul>{warns.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}
      {error && <div className="wiz-issues err" role="alert">{error}</div>}
      <PlanLimitNote error={limitError} orgId={data.orgId || null} orgName={data.orgName || ''} />

      {step > 0 && isLast && <AgreeLine className="wiz-agree muted" />}

      {step > 0 && (
        <div className="wiz-nav" role="region" aria-label="Step navigation">
          <button type="button" className="btn btn-secondary" onClick={goBack} disabled={busy}>← Back</button>
          <div className="wiz-nav-summary muted">
            {data.name || 'Untitled event'}{data.courseName ? ` · ${data.courseName}` : ''}{roster.length ? ` · ${roster.length} ${data.team_size === 1 ? 'players' : 'teams'}` : ''}
          </div>
          {isLast ? (
            <button type="button" className="wiz-launch-btn" onClick={handleCreate} disabled={busy || checks.errors.length > 0}>
              {busy ? 'Creating…' : data.go_live ? 'Create and open scoring' : 'Create event'}
            </button>
          ) : (
            <button type="button" className="wiz-launch-btn" onClick={goNext} disabled={busy}>
              {busy ? 'Saving…' : 'Next →'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
