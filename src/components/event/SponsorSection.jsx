import { publicOrigin } from '../../area.js';
import { bookLink } from '../../lib/startLinks.js';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { makeOnce } from '../../lib/makeOnce.js';
import PlanLimitNote from '../PlanLimitNote.jsx';

/* ── Sponsor management ── */
export default function SponsorSection({ eventId, sponsors: initialSponsors, onUpdate, locked = false, planName = '', holeCount = 18, orgId = null, orgName = '', ask }) {
  const [sponsors, setSponsors] = useState(initialSponsors || []);
  const [logoUrl, setLogoUrl] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [name, setName] = useState('');
  const [hole, setHole] = useState('');
  const takenHoles = new Set(sponsors.filter(sp => Number.isInteger(sp.hole_number)).map(sp => sp.hole_number));
  const [adding, setAdding] = useState(false);
  const memo = useRef({});
  // FL-61: plan limits show the note with "Ask to move up"; other errors a red line, never a browser popup.
  const [limitError, setLimitError] = useState(null);
  const [errorText, setErrorText] = useState('');
  const fail = (e) => {
    if (e && e.planLimit) { setLimitError(e); setErrorText(''); }
    else { setLimitError(null); setErrorText(e?.message || 'Something went wrong'); }
  };
  const clear = () => { setLimitError(null); setErrorText(''); };

  useEffect(() => { setSponsors(initialSponsors || []); }, [initialSponsors]);

  const handleAdd = async () => {
    if (!logoUrl.trim()) return;
    setAdding(true);
    try {
      const url = logoUrl.trim();
      await makeOnce(memo.current, JSON.stringify([url, name.trim(), hole]), {
        before: async () => sponsors, list: () => api.getSponsors(eventId), mine: (x) => (x.hole_number ?? null) === (hole ? Number(hole) : null),
        make: () => api.addSponsor(eventId, {
          logo_url: url, display_order: sponsors.length, link_url: linkUrl || undefined,
          name: name.trim() || undefined, hole_number: hole ? Number(hole) : null,
        }),
      });
      setLogoUrl(''); setLinkUrl(''); setName(''); setHole('');
      clear();
      onUpdate();
    } catch (e) { fail(e); }
    finally { setAdding(false); }
  };

  // It asks first. And while one goes, the others can't: on slow signal the
  // next logo slides under a thumb that taps again (FL-100).
  const [removing, setRemoving] = useState(false);
  const handleDelete = async (sp) => {
    const title = `Remove ${sp.name || 'this sponsor'}?`;
    if (!(ask ? await ask({ title, yes: 'Remove it', body: <p>The logo comes off the leaderboard and the TV. Signs you printed keep it.</p> }) : window.confirm(title))) return;
    setRemoving(true);
    try { await api.deleteSponsor(eventId, sp.id); clear(); await onUpdate(); }
    catch (e) { fail(e); }
    finally { setRemoving(false); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🎯 Sponsors</h2>
      {limitError && (
        <div className="plan-limit-wrap">
          <PlanLimitNote error={limitError} orgId={orgId} orgName={orgName} className="plan-limit-note" />
          <button type="button" className="plan-limit-close" aria-label="Close" onClick={() => setLimitError(null)}>✕</button>
        </div>
      )}
      {errorText && <div className="sponsor-error" role="alert">{errorText}</div>}
      {sponsors.length === 0 ? (
        <div className="empty-state" style={{ marginBottom: '1rem' }}>No sponsors yet.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
          {sponsors.map(sp => (
            <div key={sp.id} className="sponsor-card">
              <img src={sp.logo_url} alt="Sponsor" onError={(e) => { e.target.style.display = 'none'; }} />
              {(sp.hole_number || sp.name) && (
                <div style={{ fontSize: '0.8rem', color: 'var(--slate-600)', marginTop: '0.3rem' }}>
                  {[sp.hole_number ? `Hole ${sp.hole_number}` : null, sp.name].filter(Boolean).join(' · ')}
                </div>
              )}
              <button className="sponsor-delete" disabled={removing} onClick={() => handleDelete(sp)} title="Remove" aria-label={`Remove ${sp.name || 'this sponsor'}`}>✕</button>
            </div>
          ))}
        </div>
      )}
      {locked ? (
        <div className="plan-lock">Sponsor logos come with the Outing plan. You're on {planName}. <a href={publicOrigin() + bookLink('outing')}>Book an Outing</a></div>
      ) : (
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '2 1 200px' }}>
          <label className="input-label">Logo Image URL *</label>
          <input value={logoUrl} onChange={e => setLogoUrl(e.target.value)} placeholder="https://example.com/logo.png" className="input" />
        </div>
        <div style={{ flex: '1 1 150px' }}>
          <label className="input-label">Link URL</label>
          <input value={linkUrl} onChange={e => setLinkUrl(e.target.value)} placeholder="https://sponsor.com" className="input" />
        </div>
        <div style={{ flex: '1 1 140px' }}>
          <label className="input-label">Sponsor name</label>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="Acme Hardware" className="input" />
        </div>
        <div style={{ flex: '0 1 130px' }}>
          <label className="input-label">Hole</label>
          <select value={hole} onChange={e => setHole(e.target.value)} className="input">
            <option value="">Whole event</option>
            {Array.from({ length: holeCount }, (_, i) => i + 1).map(n => (
              <option key={n} value={n} disabled={takenHoles.has(n)}>Hole {n}{takenHoles.has(n) ? ' (taken)' : ''}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" onClick={handleAdd} disabled={adding || !logoUrl.trim()}>
          {adding ? 'Adding...' : '+ Add'}
        </button>
      </div>
      )}
    </div>
  );
}
