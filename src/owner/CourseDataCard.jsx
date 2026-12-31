import React, { useEffect, useState } from 'react';
import { ownerApi } from './ownerApi.js';

// Admin card for the course database key (GolfCourseAPI). The key is kept
// on the server and is never sent back to the browser.
export default function CourseDataCard() {
  const [state, setState] = useState(null);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => ownerApi.getCourseDataSetting().then(setState).catch(() => setState({ configured: false }));
  useEffect(() => { load(); }, []);

  const save = async (value) => {
    setSaving(true); setMsg('');
    try {
      await ownerApi.setCourseDataKey(value);
      setKey('');
      setMsg(value ? 'Saved. Course searches now fill in the scorecard.' : 'Key removed.');
      await load();
    } catch (e) { setMsg(e.message); }
    finally { setSaving(false); }
  };

  if (!state) return null;
  return (
    <div className="card" style={{ marginTop: '1.5rem' }}>
      <h3 style={{ fontSize: '1rem', margin: '0 0 0.5rem', color: 'var(--slate-700)' }}>Course scorecards</h3>
      {state.configured ? (
        <div style={{ fontSize: '0.9rem', color: 'var(--green-800)' }}>
          ✓ Connected to GolfCourseAPI{state.last4 ? ` (key ending ${state.last4})` : ''}. Pars, hole handicaps, tees and slope fill in by themselves.
        </div>
      ) : (
        <div style={{ fontSize: '0.9rem', color: 'var(--slate-600)' }}>
          Add a free GolfCourseAPI key so new courses fill in their scorecard by themselves. Without it, the wizard uses map data, which often has no pars.
        </div>
      )}
      {state.from !== 'env' && (
        <div className="form-row" style={{ marginTop: '0.75rem', alignItems: 'flex-end' }}>
          <div className="form-group" style={{ flex: 1 }}>
            <label>{state.configured ? 'Replace key' : 'API key'}</label>
            <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value.trim())} placeholder="Paste the key from golfcourseapi.com" />
          </div>
          <button className="btn btn-primary btn-sm" disabled={saving || key.length < 12} onClick={() => save(key)}>Save</button>
          {state.configured && <button className="btn btn-secondary btn-sm" disabled={saving} onClick={() => save('')}>Remove</button>}
        </div>
      )}
      {msg && <div style={{ fontSize: '0.85rem', marginTop: '0.5rem', color: 'var(--slate-600)' }}>{msg}</div>}
    </div>
  );
}
