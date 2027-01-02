// FL-55: "Approve and set up" on a booking request (owner only).
// One press makes the account with the plan they paid for, adds their
// organizer login, marks the request booked and emails them the welcome.
import { AREA } from '../area.js';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ownerApi } from './ownerApi.js';
import { GROUP_PLANS } from '../../functions/_season.js';
import { APPROVE_PLANS, packageInfo, invoiceForPlan, foundingEligible, nonprofitBooked } from '../../functions/_welcome.js';

const slugify = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 80);
const money = (n) => (n == null ? null : `$${n.toLocaleString('en-US')}`);

function WelcomeResult({ welcome, mailto, email }) {
  if (!welcome) return null;
  if (welcome.sent) return <div style={{ color: 'var(--green-700, #15803d)' }}>Welcome email sent to {email}.</div>;
  return (
    <div style={{ color: 'var(--amber-700, #b45309)' }}>
      {welcome.skipped === 'not sent' ? 'Welcome email not sent.' : `Welcome email didn't go${welcome.error ? ` (${welcome.error})` : welcome.skipped ? ` (${welcome.skipped})` : ''}.`}
      {mailto && <> <a href={mailto}>Send it from your own mail</a>.</>}
    </div>
  );
}

function AccessResult({ access, email }) {
  if (!access || access.added || access.already || access.automatic) return access ? <div>{email} can sign in now with the one-time code.</div> : null;
  return (
    <div style={{ color: 'var(--amber-700, #b45309)' }}>
      Add {email} to the Access group "Organizers" in Cloudflare so the sign-in code works.
    </div>
  );
}

export default function ApproveLead({ lead, onDone }) {
  const info = packageInfo(lead.package);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(lead.organization || lead.name || '');
  const [slug, setSlug] = useState(slugify(lead.organization || lead.name || ''));
  const [plan, setPlan] = useState(info.plan);
  const [email, setEmail] = useState(lead.email || '');
  const [nonprofit, setNonprofit] = useState(nonprofitBooked(lead));
  const [founding, setFounding] = useState(foundingEligible(lead));
  const [sendEmail, setSendEmail] = useState(true);
  // FL-77: a repeat booking whose email already has a group.
  const [secondAsked, setSecondAsked] = useState(!!lead.dup_has_org && !lead.org_id);
  const [allowSecond, setAllowSecond] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  // FL-104: the price of the plan picked here, which may not be the one booked.
  const invoice = invoiceForPlan(plan, { nonprofit, founding });

  const approve = async () => {
    setBusy(true); setError('');
    try {
      const r = await ownerApi.approveLead(lead.id, { name, slug, plan, email, nonprofit, founding, send_email: sendEmail, ...(allowSecond ? { allow_second_group: true } : {}) });
      setResult(r);
      onDone?.({ ...lead, status: 'booked', org_id: r.org.id, ...(r.onboarding ? { onboarding: r.onboarding } : {}) });
    } catch (e) {
      if (e?.data?.second_group) setSecondAsked(true);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div style={{ fontSize: '0.85rem', marginTop: '0.5rem', display: 'grid', gap: '0.25rem' }}>
        <div>Account ready: <Link to={`${AREA}/org/${result.org.id}`}>{result.org.name}</Link> ({GROUP_PLANS[result.org.plan]?.name}).</div>
        <AccessResult access={result.access} email={result.organizer} />
        <WelcomeResult welcome={result.welcome} mailto={result.mailto} email={lead.email} />
        {result.invoice != null && <div>Invoice to send: {money(result.invoice)}.</div>}
      </div>
    );
  }

  if (!open) {
    return (
      <button className="btn btn-primary btn-sm" style={{ marginTop: '0.5rem' }} onClick={() => setOpen(true)}>
        Approve and set up
      </button>
    );
  }

  return (
    <div style={{ marginTop: '0.5rem', padding: '0.75rem', border: '1px solid var(--slate-200)', borderRadius: 8, display: 'grid', gap: '0.5rem', fontSize: '0.85rem', maxWidth: 420 }}>
      {error && <div style={{ color: 'var(--red-500)' }}>{error}</div>}
      <label>Account name
        <input value={name} onChange={(e) => { setName(e.target.value); setSlug(slugify(e.target.value)); }} />
      </label>
      <label>Web address
        <input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} />
      </label>
      <label>Plan
        <select value={plan} onChange={(e) => setPlan(e.target.value)}>
          {APPROVE_PLANS.map((id) => <option key={id} value={id}>{GROUP_PLANS[id].name}</option>)}
        </select>
      </label>
      <label>Organizer email (their sign-in)
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label><input type="checkbox" checked={nonprofit} onChange={(e) => setNonprofit(e.target.checked)} /> Nonprofit price ($50 off an outing, 20% off a standard Course Season)</label>
      {plan === 'course_season' && (
        <label><input type="checkbox" checked={founding} onChange={(e) => setFounding(e.target.checked)} /> Founding course rate ($995, booked by March 1, 2027)</label>
      )}
      <label><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} /> Email the welcome to {lead.email} now</label>
      {secondAsked && (
        <label><input type="checkbox" checked={allowSecond} onChange={(e) => setAllowSecond(e.target.checked)} /> Make a second group anyway (this email already has one)</label>
      )}
      <div>{invoice != null ? `Invoice to send: ${money(invoice)} (${GROUP_PLANS[plan].name})` : `No set price for ${GROUP_PLANS[plan].name}.`}</div>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button className="btn btn-primary btn-sm" onClick={approve} disabled={busy}>{busy ? 'Setting up...' : 'Approve'}</button>
        <button className="btn btn-secondary btn-sm" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

export function ResendWelcome({ lead }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const send = async () => {
    setBusy(true); setError('');
    try { setR(await ownerApi.resendWelcome(lead.id)); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div style={{ fontSize: '0.85rem', marginTop: '0.5rem' }}>
      <Link to={`${AREA}/org/${lead.org_id}`}>Open account</Link>
      {' · '}
      <button className="btn btn-secondary btn-sm" style={{ padding: '0.1rem 0.5rem' }} onClick={send} disabled={busy}>
        {busy ? 'Sending...' : 'Send welcome again'}
      </button>
      {error && <div style={{ color: 'var(--red-500)' }}>{error}</div>}
      {r && <WelcomeResult welcome={r.welcome} mailto={r.mailto} email={lead.email} />}
    </div>
  );
}
