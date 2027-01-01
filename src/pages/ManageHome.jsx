// Home of the customer area (FL-91): the organizations this person
// organizes. Nothing of the owner's is here; that is an app of its own
// (src/owner).
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { AREA } from '../area.js';
import OrgList from '../components/OrgList.jsx';
import HelpLine from '../components/HelpLine.jsx';

export default function ManageHome() {
  const [orgs, setOrgs] = useState(null);
  const [me, setMe] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getOrgs().then(setOrgs).catch((e) => setError(e.message || 'Your events did not load. Please try again.'));
    api.getMe().then(setMe).catch(() => {});
  }, []);

  if (!orgs && !error) return <div className="page-shell"><div className="loading">Loading...</div></div>;

  return (
    <div className="page-shell">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>Your organizations</h1>
        {orgs?.length > 0 && <Link to={`${AREA}/wizard`} className="btn btn-primary btn-sm">+ New Event (Wizard)</Link>}
      </div>
      {me?.email && (
        <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '0.75rem' }}>Signed in as {me.email}</div>
      )}
      {orgs?.length > 0 ? <OrgList orgs={orgs} /> : (
        <div className="card empty-state" role={error ? 'alert' : undefined}>
          {error || 'Your email is not set up for an organization yet. Ask Fairways Live to add you.'}
        </div>
      )}
      <HelpLine />
    </div>
  );
}
