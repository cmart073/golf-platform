import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { optionsAbove } from '../lib/plans';
import { savedFreeRound } from '../lib/freeRound';
import AgreeLine from './AgreeLine.jsx';

// FL-15: "Upgrade the group" on a Free group's season page. Sends a request
// tied to this group; Chris sets the plan up and invoices it. Nothing is
// charged here. FL-36: while the request is open, the group's Free rounds
// are kept (up to 14 days) instead of clearing 72 hours after the last score.

// This device's own scorecard key, only when it belongs to this group.
export function ownScorerToken(orgSlug, saved = savedFreeRound()) {
  if (!saved || saved.season_url !== `/o/${orgSlug}/season`) return undefined;
  const m = /^\/match\/([A-Za-z0-9]{16,64})$/.exec(saved.scorer_url || '');
  return m ? m[1] : undefined;
}

// FL-58: currentPlan limits the list to plans above it; initialPlan picks
// one; orgId sends it from the admin (signed in) instead of the public page.
export default function UpgradeRequest({ orgSlug, orgId = null, groupName, onClose, currentPlan = 'group_free', initialPlan = null }) {
  const options = optionsAbove(currentPlan);
  const [plan, setPlan] = useState(options.some((o) => o.id === initialPlan) ? initialPlan : options[0]?.id);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const picked = options.find(p => p.id === plan) || options[0];
  const free = currentPlan === 'group_free';
  const box = useRef(null);
  useEffect(() => { box.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      if (orgId) await api.requestAdminUpgrade(orgId, { plan, name, email, note, website });
      else await api.requestUpgrade(orgSlug, { plan, name, email, note, website, scorer_token: ownScorerToken(orgSlug) });
      setSent(true);
    } catch (ex) {
      setError(ex.message || "That didn't go through. Please try again.");
    } finally { setBusy(false); }
  }

  return (
    <div ref={box} className="ss-panel ss-upgrade" role="dialog" aria-label={`Upgrade ${groupName}`}>
      <div className="ss-panel-head">
        <div><h2>Upgrade {groupName}</h2></div>
        <button className="ss-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      {sent ? (
        <p className="ss-upgrade-done">
          Thanks. Chris will reach out to set up {picked?.name} for {groupName}. No payment now.{free ? ' Your rounds are kept for up to 14 days while that happens.' : ''}
        </p>
      ) : (
        <form onSubmit={submit} className="ss-upgrade-form">
          <fieldset className="ss-upgrade-plans">
            <legend>Plan</legend>
            {options.map(p => (
              <label key={p.id} className={`ss-upgrade-plan ${plan === p.id ? 'active' : ''}`}>
                <input type="radio" name="plan" value={p.id} checked={plan === p.id} onChange={() => setPlan(p.id)} />
                <strong>{p.name}</strong> <span>{p.price} a season{p.perPlayer ? `, ${p.perPlayer}` : ''}</span>
                <ul className="ss-upgrade-adds">{(p.adds || []).map((a) => <li key={a}>{a}</li>)}</ul>
              </label>
            ))}
          </fieldset>
          <label>Your name<input value={name} onChange={e => setName(e.target.value)} maxLength={120} required autoComplete="name" /></label>
          <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={160} required autoComplete="email" /></label>
          <label>Note (optional)<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={3} /></label>
          <input className="ss-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
          {error && <p className="ss-upgrade-error" role="alert">{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Sending...' : 'Send upgrade request'}</button>
          <AgreeLine className="muted ss-upgrade-fine" />
          <p className="muted ss-upgrade-fine">No payment now. Chris sets up the plan for this group and sends an invoice.</p>
        </form>
      )}
    </div>
  );
}
