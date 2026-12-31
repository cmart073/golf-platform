import React, { useEffect, useState } from 'react';
import { ownerApi } from './ownerApi.js';

// Owner-only card: which emails may manage which organization. An organizer
// signs in with an emailed code and sees only the organizations listed here.
export default function OrganizersCard({ orgs }) {
  const [rows, setRows] = useState(null);
  const [orgId, setOrgId] = useState('');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => ownerApi.getMembers().then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!orgId && orgs?.length) setOrgId(orgs[0].id); }, [orgs, orgId]);

  const add = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await ownerApi.addMember(orgId, email);
      setEmail('');
      setMsg(r.existed ? `${r.email} already manages ${r.org_name}.` : `${r.email} can now manage ${r.org_name}.`);
      await load();
    } catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  };

  const remove = async (row) => {
    if (!window.confirm(`Remove ${row.email} from ${row.org_name}? They will no longer see it.`)) return;
    setBusy(true); setMsg('');
    try { await ownerApi.removeMember(row.id); await load(); }
    catch (e) { setMsg(e.message); }
    finally { setBusy(false); }
  };

  if (rows === null) return null;
  return (
    <div className="card" style={{ marginTop: '1.5rem' }}>
      <h3 style={{ fontSize: '1rem', margin: '0 0 0.5rem', color: 'var(--slate-700)' }}>Organizer logins</h3>
      <div style={{ fontSize: '0.9rem', color: 'var(--slate-600)', marginBottom: '0.75rem' }}>
        Each email here signs in with a code sent to that email. They see only their own organization: its events, teams, scores and seasons. Booking requests and settings stay with you.
      </div>
      {rows.length > 0 && (
        <div style={{ display: 'grid', gap: '0.4rem', marginBottom: '0.75rem' }}>
          {rows.map((r) => (
            <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', borderTop: '1px solid var(--slate-200)', paddingTop: '0.4rem', fontSize: '0.9rem' }}>
              <span><strong>{r.email}</strong> · {r.org_name}</span>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => remove(r)}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <div className="form-row" style={{ alignItems: 'flex-end' }}>
        <div className="form-group">
          <label>Organization</label>
          <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {(orgs || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <div className="form-group" style={{ flex: 1 }}>
          <label>Organizer email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="name@example.com" />
        </div>
        <button className="btn btn-primary btn-sm" disabled={busy || !orgId || !email.includes('@')} onClick={add}>Add</button>
      </div>
      {msg && <div style={{ fontSize: '0.85rem', marginTop: '0.5rem', color: 'var(--slate-600)' }}>{msg}</div>}
    </div>
  );
}
