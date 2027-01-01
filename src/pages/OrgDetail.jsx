import { AREA, AREA_NAME, OWNER_AREA, publicOrigin } from '../area.js';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import SeasonSettings from '../components/SeasonSettings';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { rematchDefaults } from '../lib/rematch.js';
import { longDay, setPlan } from '../lib/setPlan.js';
import { shortDate, longDate } from '../../functions/_pricing.js';
import '../styles/org-dashboard.css';

function CreateCourseModal({ orgId, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [pars, setPars] = useState(() => {
    const p = {};
    for (let i = 1; i <= 18; i++) p[i] = 4;
    return p;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    if (!name.trim()) { setError('Course name is required'); return; }
    setSaving(true);
    setError('');
    try {
      const course = await api.createCourse(orgId, { name, city, state, pars });
      onCreated(course);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Create Course</h2>
        {error && <div style={{ color: 'var(--red-500)', marginBottom: '1rem', fontSize: '0.9rem' }}>{error}</div>}
        <div className="form-group">
          <label>Course Name *</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Pine Valley Golf Club" />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label>City</label>
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Pine Valley" />
          </div>
          <div className="form-group">
            <label>State</label>
            <input value={state} onChange={(e) => setState(e.target.value)} placeholder="NJ" />
          </div>
        </div>

        <div className="form-group">
          <label>Front 9 — Pars</label>
          <div className="pars-grid">
            {[1,2,3,4,5,6,7,8,9].map((h) => (
              <div className="hole-cell" key={h}>
                <label>{h}</label>
                <input type="number" min="3" max="6" value={pars[h]}
                  onChange={(e) => setPars({ ...pars, [h]: parseInt(e.target.value) || 4 })} />
              </div>
            ))}
          </div>
        </div>
        <div className="form-group">
          <label>Back 9 — Pars</label>
          <div className="pars-grid">
            {[10,11,12,13,14,15,16,17,18].map((h) => (
              <div className="hole-cell" key={h}>
                <label>{h}</label>
                <input type="number" min="3" max="6" value={pars[h]}
                  onChange={(e) => setPars({ ...pars, [h]: parseInt(e.target.value) || 4 })} />
              </div>
            ))}
          </div>
        </div>

        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Create Course'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CloneEventModal({ source, onClose, onCloned, allowSponsors = true, rematch = false }) {
  const todayPlus1 = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  // FL-18 Rematch: same setup plus the same teams and players, dated today.
  const today = rematchDefaults(source).date;

  const [name, setName] = useState(rematch ? rematchDefaults(source).name : source.name);
  const [slug, setSlug] = useState(rematch ? rematchDefaults(source).slug : (source.slug || '').replace(/-?\d{4}.*$/, '') + '-' + new Date().getFullYear());
  const [date, setDate] = useState(rematch ? today : todayPlus1);
  const [copySponsors, setCopySponsors] = useState(allowSponsors);
  const [copyTeams, setCopyTeams] = useState(rematch);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async () => {
    if (!slug.trim()) { setError('Slug is required'); return; }
    setSaving(true);
    setError('');
    try {
      const cloned = await api.cloneEvent(source.id, {
        name,
        slug,
        date: date || null,
        copy_sponsors: copySponsors,
        copy_teams: copyTeams,
      });
      onCloned(cloned);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{rematch ? 'Rematch' : 'Clone Event'}</h2>
        <p style={{ color: 'var(--slate-500)', fontSize: '0.9rem', marginTop: '-0.5rem' }}>
          {rematch ? <>Starting a new draft of <strong>{source.name}</strong> with the same setup, teams and players. Scores are not copied, and every team gets a new scoring link.</>
            : <>Cloning <strong>{source.name}</strong>. Scores and links are never copied; teams only if you tick the box.</>}
        </p>
        {error && <div style={{ color: 'var(--red-500)', marginBottom: '0.75rem', fontSize: '0.9rem' }}>{error}</div>}
        <div className="form-group">
          <label>Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="form-group">
          <label>Slug *</label>
          <input value={slug} onChange={(e) => setSlug(e.target.value)} />
        </div>
        <div className="form-group">
          <label>Date</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {allowSponsors && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', marginBottom: '1rem' }}>
            <input type="checkbox" checked={copySponsors} onChange={(e) => setCopySponsors(e.target.checked)} />
            Also copy sponsors
          </label>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', marginBottom: '1rem' }}>
          <input type="checkbox" checked={copyTeams} onChange={(e) => setCopyTeams(e.target.checked)} />
          Also copy teams and players
        </label>
        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : rematch ? 'Start rematch' : 'Clone Event'}
          </button>
        </div>
      </div>
    </div>
  );
}

const FEATURE_ROWS = [
  { key: 'players', label: 'Players in an event' },
  { key: 'branding', label: 'Your logo and colors', first: 'Crew' },
  { key: 'double_points', label: 'Double-points rounds', first: 'Foursome' },
  { key: 'best_rounds', label: 'Count only best rounds', first: 'Crew' },
  { key: 'custom_points', label: 'Custom points by place', first: 'League' },
  { key: 'rematch', label: 'One-tap rematch', first: 'Foursome' },
  { key: 'sponsors', label: 'Sponsor logos', first: 'Full access' },
];

function planPrice(p) {
  if (p.event_limit) return `$${p.price}, one event`;
  if (p.season_end) return `$${p.price.toLocaleString('en-US')}, April 1 to October 31`;
  if (!p.group) return 'Outings, courses and paid setups';
  return p.price ? `$${p.price} a season` : 'Free';
}

function BrandingCard({ org, plan, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [name, setName] = useState(org.name || '');
  const [slug, setSlug] = useState(org.slug || '');
  const [logoUrl, setLogoUrl] = useState(org.logo_url || '');
  const [brandColor, setBrandColor] = useState(org.brand_color || '');
  const locked = !OWNER_AREA && !plan.features?.branding;

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const body = { name, slug };
      if (!locked) { body.logo_url = logoUrl || null; body.brand_color = brandColor || null; }
      await api.patchOrg(org.id, body);
      setNotice('Saved.');
      onSaved();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  };

  return (
    <div className="card od-card">
      <div className="od-card-head">
        <div>
          <h2>Name and look</h2>
          <p className="od-muted">The name and web address show on every public page.</p>
        </div>
      </div>
      {error && <div className="od-error" role="alert">{error}</div>}
      {notice && <div className="od-notice">{notice}</div>}
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="od-name">Name</label>
          <input id="od-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="od-slug">Web address</label>
          <div className="od-slug">
            <span>/o/</span>
            <input id="od-slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </div>
        </div>
      </div>

      <div className={`od-brand${locked ? ' is-locked' : ''}`}>
        <div className="od-brand-head">
          <strong>Logo and colors</strong>
          {locked && <span className="od-lock-chip">Crew plan and up</span>}
        </div>
        {locked ? (
          <p className="od-muted" style={{ margin: 0 }}>
            Your pages use the Fairways Live look on the {plan.name} plan. The Crew plan adds your group's logo and colors.
            {' '}<a href={CONTACT_MAILTO}>Ask about moving up</a>.
          </p>
        ) : (
          <>
            <div className="form-group">
              <label htmlFor="od-logo">Logo web address</label>
              <input id="od-logo" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://example.com/logo.png" />
              {logoUrl && <img className="od-logo-preview" src={logoUrl} alt="Logo preview" />}
            </div>
            <div className="form-group">
              <label htmlFor="od-color">Brand color</label>
              <div className="od-color">
                <input type="color" value={brandColor || '#14532d'} onChange={(e) => setBrandColor(e.target.value)} aria-label="Pick a brand color" />
                <input id="od-color" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} placeholder="#14532d" />
                {brandColor && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setBrandColor('')}>Clear</button>}
              </div>
            </div>
          </>
        )}
      </div>

      <button className="btn btn-primary" onClick={handleSave} disabled={saving || !name.trim() || !slug.trim()}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

function PlanCard({ data, onChanged }) {
  const { plan, plans, usage } = data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changePlan = async (id) => {
    setBusy(true);
    setError('');
    try { if (await setPlan(data.org.id, id)) onChanged(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // FL-52: stop a group's code (say it leaked). Codes are stored as a hash,
  // so they can't be shown, only turned off; the group makes a new one
  // from its scorecard.
  const [codeNote, setCodeNote] = useState('');
  const clearCode = async () => {
    if (!window.confirm("Turn off this group's code? It stops working right away. The group can make a new one from its scorecard.")) return;
    setBusy(true);
    setError('');
    setCodeNote('');
    try { await api.clearGroupCode(data.org.id); setCodeNote('Group code turned off. The group can make a new one from its scorecard.'); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // FL-56: the Course Season end date and founding flag (owner only).
  const [endsOn, setEndsOn] = useState(data.plan_ends_on || '');
  const saveTerms = async (patch) => {
    setBusy(true);
    setError('');
    try { await api.patchSeason(data.org.id, patch); onChanged(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const has = (key) => (key === 'players' ? true : !!plan.features?.[key]);
  const value = (key) => {
    if (key === 'players') return plan.players == null ? 'No limit' : `Up to ${plan.players}`;
    return has(key) ? 'Included' : '';
  };

  return (
    <div className="card od-card">
      <div className="od-card-head">
        <div>
          <h2>{plan.name} plan</h2>
          <p className="od-muted">{planPrice(plan)}</p>
        </div>
        {OWNER_AREA && plans && (
          <label className="od-plan-select">
            <span>Change plan</span>
            <select value={plan.id} disabled={busy} onChange={(e) => changePlan(e.target.value)}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {error && <div className="od-error" role="alert">{error}</div>}
      {data.free_kept && (
        <p role="status">
          {data.free_kept.rounds === 1 ? 'One round' : `${data.free_kept.rounds} rounds`} from before the move to Free: kept until {longDay(data.free_kept.until)}, then deleted. On a paid plan before that day, nothing is lost.
        </p>
      )}
      <ul className="od-features">
        {FEATURE_ROWS.map((f) => (
          <li key={f.key} className={has(f.key) ? 'on' : 'off'}>
            <span className="od-feature-mark" aria-hidden="true">{has(f.key) ? '✓' : '🔒'}</span>
            <span className="od-feature-label">{f.label}</span>
            <span className="od-feature-value">{has(f.key) ? value(f.key) : `${f.first} plan`}</span>
          </li>
        ))}
      </ul>
      {plan.players != null && (
        <p className="od-muted">
          Your largest event has {usage.largest_event_players} of {plan.players} players.
        </p>
      )}
      {plan.event_limit && (
        <p className="od-muted">
          {Math.min(data.top_events || 0, plan.event_limit)} of {plan.event_limit} event{plan.event_limit === 1 ? '' : 's'}. One more draft is allowed for a test run.
        </p>
      )}
      {plan.season_end && OWNER_AREA && (
        <div className="od-plan-terms">
          <label>
            <span>Season ends</span>
            <input type="date" value={endsOn} disabled={busy} onChange={(e) => setEndsOn(e.target.value)}
              onBlur={() => { if ((endsOn || null) !== (data.plan_ends_on || null)) saveTerms({ plan_ends_on: endsOn || null }); }} />
          </label>
          <label className="od-plan-check">
            <input type="checkbox" checked={!!data.plan_founding} disabled={busy}
              onChange={(e) => saveTerms({ plan_founding: e.target.checked })} />
            <span>Founding rate (2027)</span>
          </label>
        </div>
      )}
      {plan.season_end && !OWNER_AREA && data.plan_ends_on && (
        <p className="od-muted">
          {data.season_state === 'ended'
            ? `Your season ended on ${longDate(data.plan_ends_on)}. Your events and results stay viewable; renew to set up new events.`
            : `Your season runs through ${longDate(data.plan_ends_on)}.`}
        </p>
      )}
      {!OWNER_AREA && (
        <p className="od-muted">
          To change plans, email <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.
        </p>
      )}
      {OWNER_AREA && <p className="od-muted">Only you can change the plan. Organizers see it here but can't change it.</p>}
      {plan.group && (
        <div className="od-group-code">
          <p className="od-muted">
            Group code: the group's players use it on Log in to get back to their scorecard.
            If it got passed around, turn it off and the group can make a new one.
          </p>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={clearCode} data-testid="clear-group-code">Turn off group code</button>
          {codeNote && <p className="od-muted" role="status">{codeNote}</p>}
        </div>
      )}
    </div>
  );
}

function CoursesCard({ orgId, courses: all, onAdd }) {
  const courses = all.filter((c) => c.org_id === orgId);
  const shared = all.length - courses.length;
  return (
    <div className="card od-card">
      <div className="od-card-head">
        <div>
          <h2>Courses</h2>
          <p className="od-muted">Courses you added. The setup wizard can also find a course and fill in its scorecard.</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={onAdd}>+ Add course</button>
      </div>
      {courses.length === 0 ? (
        <div className="empty-state">No courses of your own yet. Add one here, or pick one while you set up an event.</div>
      ) : (
        <ul className="od-list">
          {courses.map((c) => (
            <li key={c.id} className="od-list-row">
              <div>
                <div className="od-row-title">{c.name}</div>
                <div className="od-muted">{[c.city, c.state].filter(Boolean).join(', ') || 'No location'}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {shared > 0 && <p className="od-muted">{shared} more course{shared === 1 ? '' : 's'} from the shared list can be picked in the setup wizard.</p>}
    </div>
  );
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'draft', label: 'Drafts' },
  { id: 'completed', label: 'Finished' },
];

function fmtDate(d) {
  if (!d) return 'No date';
  const dt = new Date(`${String(d).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function EventsCard({ data, orgId, onClone, onRematch, onDelete, deleting }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const { events, plan } = data;
  const counts = useMemo(() => ({
    all: events.length,
    live: events.filter((e) => e.status === 'live').length,
    draft: events.filter((e) => e.status === 'draft').length,
    completed: events.filter((e) => e.status === 'completed').length,
  }), [events]);
  const shown = events.filter((e) => (filter === 'all' || e.status === filter)
    && (!q.trim() || e.name.toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <div className="card od-card">
      <div className="od-card-head">
        <div>
          <h2>Events</h2>
          <p className="od-muted">Open an event to run scoring, teams and the leaderboard.</p>
        </div>
        <Link to={`${AREA}/wizard?org=${orgId}`} className="btn btn-primary btn-sm">+ New event</Link>
      </div>

      {events.length === 0 ? (
        <div className="od-empty">
          <strong>No events yet</strong>
          <p>Set up your first event. It takes about two minutes.</p>
          <Link to={`${AREA}/wizard?org=${orgId}`} className="btn btn-primary">Set up an event</Link>
        </div>
      ) : (
        <>
          <div className="od-toolbar">
            <div className="od-filters" role="tablist" aria-label="Filter events">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" role="tab" aria-selected={filter === f.id}
                  className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>
                  {f.label}<span className="od-count">{counts[f.id]}</span>
                </button>
              ))}
            </div>
            {events.length > 5 && (
              <input className="od-search" type="search" value={q} onChange={(e) => setQ(e.target.value)}
                placeholder="Find an event" aria-label="Find an event" />
            )}
          </div>
          {shown.length === 0 ? (
            <div className="empty-state">No events match.</div>
          ) : (
            <ul className="od-list">
              {shown.map((e) => {
                const over = plan.players != null && e.players > plan.players;
                return (
                  <li key={e.id} className="od-event">
                    <Link to={`${AREA}/event/${e.id}`} className="od-event-main">
                      <div className="od-row-title">
                        {e.status === 'live' && <span className="od-live-dot" aria-hidden="true" />}
                        {e.name}
                      </div>
                      <div className="od-event-meta">
                        <span>{fmtDate(e.date)}</span>
                        <span>{e.holes} holes</span>
                        <span className={over ? 'od-over' : ''}>
                          {e.players} player{e.players === 1 ? '' : 's'}{over ? ` (plan covers ${plan.players})` : ''}
                        </span>
                      </div>
                    </Link>
                    <span className={`badge badge-${e.status}`}>{e.status === 'completed' ? 'Finished' : e.status}</span>
                    <div className="od-event-actions">
                      <Link to={`${AREA}/event/${e.id}`} className="btn btn-secondary btn-sm">Manage</Link>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onClone(e)}
                        title="Copy this event's setup into a new draft">Copy</button>
                      {e.status === 'completed' && onRematch && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onRematch(e)}
                          title="Same setup, teams and players, dated today">Rematch</button>
                      )}
                      <button type="button" className="btn btn-sm od-delete" onClick={() => onDelete(e)}
                        disabled={deleting === e.id} aria-label={`Delete ${e.name}`}>
                        {deleting === e.id ? '…' : 'Delete'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const TABS = [
  { id: 'events', label: 'Events' },
  { id: 'season', label: 'Season' },
  { id: 'settings', label: 'Name and look' },
  { id: 'courses', label: 'Courses' },
  { id: 'plan', label: 'Plan' },
];

export default function OrgDetail() {
  const { orgId } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'events';
  const [data, setData] = useState(null);
  const [courses, setCourses] = useState([]);
  const [error, setError] = useState('');
  const [showCourseModal, setShowCourseModal] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [cloneSource, setCloneSource] = useState(null);
  const [rematchSource, setRematchSource] = useState(null);

  const load = useCallback(async () => {
    try {
      const [summary, c] = await Promise.all([api.getOrgSummary(orgId), api.getCourses(orgId)]);
      setData(summary);
      setCourses(c);
      setError('');
    } catch (err) {
      setError(err.message || 'This organization did not load.');
    }
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  const setTab = (id) => setParams(id === 'events' ? {} : { tab: id }, { replace: true });

  const handleDelete = async (e) => {
    if (!confirm(`Delete "${e.name}"? This removes its teams, scores and game data for good.`)) return;
    setDeleting(e.id);
    try { await api.deleteEvent(e.id); await load(); }
    catch (err) { alert('Delete failed: ' + err.message); }
    finally { setDeleting(null); }
  };

  if (error && !data) {
    return (
      <div className="page-shell">
        <div className="breadcrumb"><Link to={AREA}>{AREA_NAME}</Link> / Organization</div>
        <div className="card od-card">
          <p className="od-error" role="alert">{error}</p>
          <button className="btn btn-secondary" onClick={load}>Try again</button>
        </div>
      </div>
    );
  }
  if (!data) return <div className="page-shell"><div className="loading">Loading...</div></div>;

  const { org, plan, usage } = data;
  const limit = plan.players;
  const pct = limit ? Math.min(100, Math.round((usage.largest_event_players / limit) * 100)) : 0;
  const initial = (org.name || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="page-shell od-shell">
      <div className="breadcrumb"><Link to={AREA}>{AREA_NAME}</Link> / {org.name}</div>

      <header className="od-header">
        <div className="od-identity">
          {org.logo_url
            ? <img className="od-avatar" src={org.logo_url} alt="" />
            : <span className="od-avatar od-avatar-letter" style={org.brand_color ? { background: org.brand_color } : undefined}>{initial}</span>}
          <div>
            <h1>{org.name}</h1>
            <div className="od-header-meta">
              <button type="button" className="od-plan-chip" onClick={() => setTab('plan')}>{plan.name}</button>
              <span>/o/{org.slug}</span>
              {org.season_tracking && <a href={`${publicOrigin()}/o/${org.slug}/season`} target="_blank" rel="noreferrer">Season page ↗</a>}
            </div>
          </div>
        </div>
        <Link to={`${AREA}/wizard?org=${orgId}`} className="btn btn-primary od-new">+ New event</Link>
      </header>

      {plan.season_end && data.season_state === 'ending' && data.plan_ends_on && (
        <div className="od-banner" role="status">Season ends {shortDate(data.plan_ends_on)}.</div>
      )}
      {plan.season_end && data.season_state === 'ended' && data.plan_ends_on && (
        <div className={`od-banner${OWNER_AREA ? '' : ' warn'}`} role="status">
          Season ended {shortDate(data.plan_ends_on)}: results stay viewable; renew to add events.
        </div>
      )}

      {data.over_limit && (
        <div className={`od-banner${OWNER_AREA ? '' : ' warn'}`} role="status">
          An event has more players than the {plan.name} plan covers ({limit}).
          {OWNER_AREA ? ' You can go past it as the owner, or move them to a bigger plan.' : ' Organizers cannot add more players until the plan changes.'}
        </div>
      )}

      <section className="od-stats" aria-label="At a glance">
        <div className="od-stat">
          <span className="od-stat-label">Events</span>
          <span className="od-stat-num">{usage.events}</span>
          <span className="od-stat-sub">{usage.completed} finished</span>
        </div>
        <div className={`od-stat${usage.live ? ' is-live' : ''}`}>
          <span className="od-stat-label">Live now</span>
          <span className="od-stat-num">{usage.live}</span>
          <span className="od-stat-sub">{usage.live ? 'Scoring is open' : 'Nothing live'}</span>
        </div>
        <div className={`od-stat${data.over_limit ? ' is-over' : ''}`}>
          <span className="od-stat-label">Most players</span>
          <span className="od-stat-num">
            {usage.largest_event_players}{limit != null && <small> / {limit}</small>}
          </span>
          {limit != null ? (
            <span className="od-meter" aria-label={`${usage.largest_event_players} of ${limit} players`}><span style={{ width: `${pct}%` }} /></span>
          ) : <span className="od-stat-sub">In one event, no limit</span>}
        </div>
        <div className="od-stat">
          <span className="od-stat-label">Courses</span>
          <span className="od-stat-num">{usage.courses}</span>
          <span className="od-stat-sub">Added by you</span>
        </div>
      </section>

      <nav className="od-tabs" role="tablist" aria-label="Organization sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
            className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </nav>

      <div className="od-panel">
        {tab === 'events' && (
          <EventsCard data={data} orgId={orgId} onClone={setCloneSource} onRematch={OWNER_AREA || plan.features?.rematch ? setRematchSource : null} onDelete={handleDelete} deleting={deleting} />
        )}
        {tab === 'season' && <SeasonSettings orgId={orgId} />}
        {tab === 'settings' && <BrandingCard key={`${org.name}|${org.logo_url}|${org.brand_color}`} org={org} plan={plan} onSaved={load} />}
        {tab === 'courses' && <CoursesCard orgId={orgId} courses={courses} onAdd={() => setShowCourseModal(true)} />}
        {tab === 'plan' && <PlanCard key={`${data.plan.id}|${data.plan_ends_on || ''}`} data={data} onChanged={load} />}
      </div>

      {showCourseModal && (
        <CreateCourseModal
          orgId={orgId}
          onClose={() => setShowCourseModal(false)}
          onCreated={(c) => { setCourses([...courses, c]); load(); }}
        />
      )}

      {cloneSource && (
        <CloneEventModal
          source={cloneSource}
          allowSponsors={OWNER_AREA || !!plan.features?.sponsors}
          onClose={() => setCloneSource(null)}
          onCloned={() => load()}
        />
      )}

      {rematchSource && (
        <CloneEventModal
          source={rematchSource}
          rematch
          allowSponsors={OWNER_AREA || !!plan.features?.sponsors}
          onClose={() => setRematchSource(null)}
          onCloned={() => load()}
        />
      )}
    </div>
  );
}
