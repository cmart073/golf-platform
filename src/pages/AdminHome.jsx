import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { planInfo } from '../../functions/_plan_limits.js';
import { seasonState, shortDate, longDate, endsWithin } from '../../functions/_pricing.js';
import CourseDataCard from '../components/CourseDataCard';
import OrganizersCard from '../components/OrganizersCard';
import { holdDaysLeft, sortLeadsForAdmin } from '../lib/upgradeHold';
import HelpLine from '../components/HelpLine.jsx';
import { ONBOARDING_STEPS, onboardingCount } from '../../functions/_onboarding.js';
import ApproveLead, { ResendWelcome } from '../components/ApproveLead.jsx';

// FL-34: which outing's "Live scoring by Fairways Live" link sent this
// visitor. Anyone can type a ref, so this is a hint, not proof.
const VIA_LABEL = { lb: 'leaderboard', tv: 'TV', recap: 'results page', embed: 'website embed', grp: 'group board' };
// FL-56: where a Course Season stands, for the org row. Nothing for other plans.
function seasonLine(org) {
  if (org.group_plan !== 'course_season' || !org.plan_ends_on) return null;
  const state = seasonState(org.plan_ends_on);
  if (state === 'ending') return `Season ends ${shortDate(org.plan_ends_on)}`;
  if (state === 'ended') return `Season ended ${shortDate(org.plan_ends_on)}: results stay viewable; renew to add events`;
  return null;
}

// FL-54: founding and nonprofit notes on a booking request.
function leadChips(l) {
  const chips = [];
  if (Number(l.founding) === 1) chips.push('Founding $995 (2027)');
  if (Number(l.nonprofit) === 1) chips.push(l.ein ? `Nonprofit, EIN ${l.ein}` : 'Nonprofit, letter to follow');
  return chips;
}

// FL-70: a paid group already playing before its invoice.
function heldLine(l) {
  const until = l.held_until ? new Date(l.held_until) : null;
  if (!until || Number.isNaN(until.getTime())) return 'Group already playing, waiting on your approval';
  return until.getTime() > Date.now()
    ? `Group already playing: approve by ${until.toLocaleDateString()} or it locks (nothing is deleted)`
    : 'Group locked: not approved in time (approve to unlock)';
}

function refLine(l) {
  const who = l.ref_org_name || l.ref_org;
  const where = VIA_LABEL[l.ref_via];
  if (l.ref_via === 'grp') return `Came from ${who} (group board)`;
  return `Came from ${who}'s outing${where ? ` (${where})` : ''}`;
}

// FL-42: the 8 onboarding steps on a booking request. Hidden until
// migration 0034 adds leads.onboarding_json (the list then has no
// onboarding field), with a short note instead.
function OnboardingChecklist({ lead, onToggle }) {
  const [open, setOpen] = useState(false);
  if (!lead.onboarding) {
    return <div style={{ color: 'var(--slate-400)', fontSize: '0.8rem', marginTop: '0.25rem' }}>Onboarding checklist: not switched on yet.</div>;
  }
  const done = onboardingCount(lead.onboarding);
  return (
    <div style={{ marginTop: '0.35rem' }}>
      <button type="button" className="btn btn-secondary" style={{ padding: '0.15rem 0.5rem', fontSize: '0.8rem' }} onClick={() => setOpen(v => !v)} aria-expanded={open}>
        Onboarding {done} of {ONBOARDING_STEPS.length}
      </button>
      {open && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '0.5rem 0 0', display: 'grid', gap: '0.35rem' }}>
          {ONBOARDING_STEPS.map((step) => {
            const id = `ob-${lead.id}-${step.key}`;
            const st = lead.onboarding[step.key] || {};
            return (
              <li key={step.key} style={{ fontSize: '0.85rem' }}>
                <label htmlFor={id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input id={id} type="checkbox" checked={!!st.done} onChange={(e) => onToggle(lead.id, step.key, e.target.checked)} style={{ marginTop: '0.2rem' }} />
                  <span>
                    <strong>{step.label}</strong>{st.done && st.at ? <span style={{ color: 'var(--slate-400)' }}> · {new Date(st.at).toLocaleDateString()}</span> : null}
                    <div style={{ color: 'var(--slate-500)', fontSize: '0.8rem' }}>{step.how}</div>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// FL-77: a repeat request from the same email (30 days).
export function dupLine(l) {
  const when = l.dup_of_at ? new Date(l.dup_of_at).toLocaleDateString() : '';
  const who = [l.dup_of_name, when].filter(Boolean).join(', ');
  return `Same email as an earlier request${who ? ` (${who})` : ''}.${l.dup_has_org ? ' Group already made.' : ''}`;
}

export default function AdminHome() {
  const [orgs, setOrgs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [orgPlan, setOrgPlan] = useState('full');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [leads, setLeads] = useState([]);
  const [stale, setStale] = useState(null);
  const [showStale, setShowStale] = useState(false);
  const [me, setMe] = useState(null);
  const [freeClear, setFreeClear] = useState(null); // FL-19
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    api.getOrgs().then(setOrgs).catch(console.error).finally(() => setLoading(false));
    api.getMe().then((m) => {
      setMe(m);
      if (m.owner) {
        api.getLeads().then(setLeads).catch(() => setLeads([]));
        api.getStaleLeads().then(setStale).catch(() => setStale(null));
        api.getFreeRetention().then(setFreeClear).catch(() => setFreeClear(null));
      }
    }).catch(() => setMe({ owner: false }));
  }, []);
  const isOwner = !!me?.owner;

  const toggleOnboarding = async (id, key, value) => {
    try {
      const r = await api.setLeadOnboarding(id, { [key]: value });
      setLeads(prev => prev.map(l => (l.id === id ? { ...l, onboarding: r.onboarding } : l)));
    } catch (e) {
      alert(e.message || 'Could not save that step.');
    }
  };

  const updateLead = async (id, status) => {
    await api.setLeadStatus(id, status);
    setLeads(prev => prev.map(l => (l.id === id ? { ...l, status } : l)));
  };

  // FL-55: a paid booking that isn't set up yet can be approved in one press.
  // FL-70: a group that started on its booking link waits here for approval too.
  const canApprove = (l) => (!l.org_id || !!l.held_plan) && l.source !== 'season_upgrade' && l.source !== 'admin_upgrade' && l.status !== 'closed' && l.package !== 'Group: Free';
  const [justApproved, setJustApproved] = useState([]);
  const approved = (l) => {
    setJustApproved(prev => [...prev, l.id]);
    setLeads(prev => prev.map(x => (x.id === l.id ? { ...x, status: l.status, org_id: l.org_id, ...(l.onboarding && x.onboarding ? { onboarding: l.onboarding } : {}) } : x)));
    api.getOrgs().then(setOrgs).catch(() => {});
  };

  const handleNameChange = (val) => {
    setOrgName(val);
    setOrgSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''));
  };

  const handleCreate = async () => {
    if (!orgName.trim() || !orgSlug.trim()) { setError('Name and slug are required'); return; }
    setSaving(true);
    setError('');
    try {
      const org = await api.createOrg({ name: orgName, slug: orgSlug });
      // Save what they paid for. A friend group gets its season switched on.
      const isGroup = planInfo(orgPlan).group;
      await api.patchSeason(org.id, { group_plan: orgPlan, ...(isGroup ? { season_tracking: true } : {}) });
      setOrgs(prev => [org, ...prev]);
      setOrgName('');
      setOrgSlug('');
      setOrgPlan('full');
      setShowForm(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="page-shell"><div className="loading">Loading...</div></div>;

  return (
    <div className="page-shell">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>Organizations</h1>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <Link to="/admin/wizard" className="btn btn-primary btn-sm">+ New Event (Wizard)</Link>
          {isOwner && (
            <button className="btn btn-secondary btn-sm" onClick={() => setShowForm(f => !f)}>
              {showForm ? 'Cancel' : '+ New Org'}
            </button>
          )}
        </div>
      </div>

      {showForm && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <h3 style={{ fontSize: '1rem', marginBottom: '1rem', color: 'var(--slate-700)' }}>New Organization</h3>
          {error && <div style={{ color: 'var(--red-500)', marginBottom: '0.75rem', fontSize: '0.9rem' }}>{error}</div>}
          <div className="form-row">
            <div className="form-group">
              <label>Name *</label>
              <input value={orgName} onChange={(e) => handleNameChange(e.target.value)} placeholder="My Golf League" />
            </div>
            <div className="form-group">
              <label>Slug *</label>
              <input value={orgSlug} onChange={(e) => setOrgSlug(e.target.value)} placeholder="my-golf-league" />
            </div>
          </div>
          <div className="form-group">
            <label>What they paid for</label>
            <select value={orgPlan} onChange={(e) => setOrgPlan(e.target.value)}>
              <option value="full">Full access: other paid setups, no limits</option>
              <option value="group_free">Golf group: Free, up to 4 players</option>
              <option value="foursome">Golf group: Foursome, up to 4 players, $29 a season</option>
              <option value="crew">Golf group: Crew, up to 16 players, $79 a season</option>
              <option value="league">Golf group: League, 17+ players, $149 a season</option>
              <option value="outing">Outing, one event, $299</option>
              <option value="outing_onsite">Outing + On-site, one event, $499</option>
              <option value="course_season">Course Season, April 1 to October 31, $1,500</option>
            </select>
          </div>
          <button className="btn btn-primary" onClick={handleCreate} disabled={saving}>
            {saving ? 'Creating...' : 'Create Organization'}
          </button>
        </div>
      )}

      {leads.length > 0 && (
        <div className="card" style={{ marginBottom: '1.5rem' }}>
          <h3 style={{ fontSize: '1rem', margin: '0 0 0.75rem', color: 'var(--slate-700)' }}>
            Booking requests ({leads.filter(l => l.status === 'new').length} new)
          </h3>
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            {sortLeadsForAdmin(leads).map((l) => (
              <div key={l.id} style={{ borderTop: '1px solid var(--slate-200)', paddingTop: '0.75rem', display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '0.9rem', color: 'var(--slate-700)' }}>
                  <strong>{l.name || 'No name given'}</strong>{l.organization ? ` · ${l.organization}` : ''}
                  {leadChips(l).length > 0 && (
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', margin: '0.2rem 0' }}>
                      {leadChips(l).map((c) => <span key={c} className="plan-chip">{c}</span>)}
                    </div>
                  )}
                  {l.held_plan && <div style={{ color: 'var(--amber-700, #b45309)', fontWeight: 600 }}>{heldLine(l)}</div>}
                  {l.dup_of && <div style={{ color: 'var(--amber-700, #b45309)' }}>{dupLine(l)}</div>}
                  {holdDaysLeft(l) != null && <div style={{ color: 'var(--amber-700, #b45309)', fontWeight: 600 }}>Upgrade request: rounds kept {holdDaysLeft(l)} more {holdDaysLeft(l) === 1 ? 'day' : 'days'}</div>}
                  <div>{[l.package || 'No plan picked', l.event_name, l.event_date, l.course, l.teams ? `${l.teams} teams` : null].filter(Boolean).join(' · ')}</div>
                  <div><a href={`mailto:${l.email}`}>{l.email}</a>{l.phone ? ` · ${l.phone}` : ''}</div>
                  {l.notes && <div style={{ color: 'var(--slate-500)', marginTop: '0.25rem' }}>{l.notes}</div>}
                  {l.ref_org && <div style={{ color: 'var(--slate-500)', fontSize: '0.8rem' }}>{refLine(l)}</div>}
                  <div style={{ color: 'var(--slate-400)', fontSize: '0.8rem' }}>{new Date(l.created_at).toLocaleString()}</div>
                  <OnboardingChecklist lead={l} onToggle={toggleOnboarding} />
                  {(canApprove(l) || justApproved.includes(l.id)) && <ApproveLead lead={l} onDone={approved} />}
                  {l.org_id && !l.held_plan && l.source !== 'season_upgrade' && l.source !== 'admin_upgrade' && !justApproved.includes(l.id) && <ResendWelcome lead={l} />}
                </div>
                <select value={l.status} onChange={(e) => updateLead(l.id, e.target.value)} style={{ alignSelf: 'flex-start' }}>
                  {['new', 'contacted', 'booked', 'closed'].map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            ))}
          </div>
          {stale && (
            <div style={{ borderTop: '1px solid var(--slate-200)', marginTop: '0.75rem', paddingTop: '0.75rem', fontSize: '0.85rem', color: 'var(--slate-600)' }}>
              Older than 24 months and never booked: {stale.count}
              {stale.count > 0 && (
                <button className="btn btn-secondary" style={{ marginLeft: '0.75rem', padding: '0.2rem 0.6rem', fontSize: '0.8rem' }} onClick={() => setShowStale(v => !v)}>
                  {showStale ? 'Hide list' : 'Show list'}
                </button>
              )}
              {showStale && (
                <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem' }}>
                  {stale.leads.map(l => (
                    <li key={l.id}>{l.name || 'No name given'}{l.organization ? ` · ${l.organization}` : ''} · {l.package || 'No plan'} · {l.status} · {new Date(l.created_at).toLocaleDateString()}</li>
                  ))}
                </ul>
              )}
              <div style={{ color: 'var(--slate-400)', fontSize: '0.8rem', marginTop: '0.25rem' }}>List only. Nothing is deleted.</div>
            </div>
          )}
        </div>
      )}

      {isOwner && freeClear && (freeClear.held || []).length > 0 && (
        <div className="card" style={{ marginBottom: '1.5rem', fontSize: '0.85rem', color: 'var(--slate-600)' }}>
          <h3 style={{ fontSize: '1rem', margin: '0 0 0.5rem', color: 'var(--slate-700)' }}>
            Free groups kept for an upgrade request ({freeClear.held.length})
          </h3>
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {freeClear.held.map(h => (
              <li key={h.group}>Group {h.group} · {h.rounds} {h.rounds === 1 ? 'round' : 'rounds'} · kept until {new Date(h.held_until).toLocaleString()}</li>
            ))}
          </ul>
          <div style={{ color: 'var(--slate-400)', fontSize: '0.8rem', marginTop: '0.25rem' }}>
            Set the group's plan to keep it for good. Marking the request booked or closed starts the 72-hour clock again.
          </div>
        </div>
      )}

      {isOwner && freeClear && (freeClear.rounds.length > 0 || freeClear.empty_groups.length > 0) && (
        <div className="card" style={{ marginBottom: '1.5rem', fontSize: '0.85rem', color: 'var(--slate-600)' }}>
          <h3 style={{ fontSize: '1rem', margin: '0 0 0.5rem', color: 'var(--slate-700)' }}>
            Free rounds to clear ({freeClear.rounds.length} rounds, {freeClear.empty_groups.length} empty groups)
          </h3>
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {freeClear.rounds.map(r => (
              <li key={`${r.group}/${r.round}`}>Group {r.group} · round {r.round} · {r.teams} teams · last score {new Date(r.last_activity).toLocaleString()}</li>
            ))}
            {freeClear.empty_groups.map(g => <li key={g.group}>Empty group {g.group}</li>)}
          </ul>
          <div style={{ color: 'var(--slate-400)', fontSize: '0.8rem', marginTop: '0.25rem' }}>
            {freeClear.enabled
              ? 'These are hidden already and are deleted automatically within a few minutes of site traffic.'
              : 'Hidden from the public. The delete is switched off, so nothing is deleted.'}
          </div>
          {freeClear.enabled && (
            <button className="btn btn-secondary" style={{ marginTop: '0.5rem', padding: '0.2rem 0.6rem', fontSize: '0.8rem' }} disabled={clearing}
              onClick={async () => {
                setClearing(true);
                try { await api.runFreeRetention(); setFreeClear(await api.getFreeRetention()); } catch (e) { alert(e.message); }
                finally { setClearing(false); }
              }}>
              {clearing ? 'Clearing...' : 'Clear them now'}
            </button>
          )}
        </div>
      )}

      {me?.email && !isOwner && (
        <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '0.75rem' }}>Signed in as {me.email}</div>
      )}

      {orgs.length === 0 && !showForm ? (
        <div className="card empty-state">
          {isOwner || !me ? 'No organizations found. Click "+ New Org" to create one.' : 'Your email is not set up for an organization yet. Ask Fairways Live to add you.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
          {orgs.map((org) => (
            <Link key={org.id} to={`/admin/org/${org.id}`} style={{ textDecoration: 'none' }}>
              <div className="card" style={{ cursor: 'pointer', transition: 'box-shadow 0.15s' }}>
                <h2 style={{ fontSize: '1.25rem', color: 'var(--green-800)', margin: 0 }}>{org.name}</h2>
                <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginTop: '0.35rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="plan-chip">{planInfo(org.group_plan).name}</span>
                  <span>/{org.slug}</span>
                  {seasonLine(org) && <span>{seasonLine(org)}</span>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {isOwner && orgs.some((o) => o.group_plan === 'course_season' && endsWithin(o.plan_ends_on, 30)) && (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h3 style={{ fontSize: '1rem', margin: '0 0 0.5rem', color: 'var(--slate-700)' }}>Seasons ending in 30 days</h3>
          <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.9rem', color: 'var(--slate-700)' }}>
            {orgs.filter((o) => o.group_plan === 'course_season' && endsWithin(o.plan_ends_on, 30)).map((o) => (
              <li key={o.id}><Link to={`/admin/org/${o.id}`}>{o.name}</Link>: ends {longDate(o.plan_ends_on)}{Number(o.plan_founding) === 1 ? ' (founding rate)' : ''}</li>
            ))}
          </ul>
        </div>
      )}

      {isOwner && <OrganizersCard orgs={orgs} />}
      {isOwner && <CourseDataCard />}
      <HelpLine />
    </div>
  );
}
