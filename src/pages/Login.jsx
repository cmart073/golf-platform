import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { savedFreeRound, saveFreeRound, parseScorecardLink } from '../lib/freeRound';
import '../styles/season.css';

// FL-14: one Log in page for everyone. Free golf groups have no account:
// they get back to their round from this phone's saved round, their group
// code or their scorecard link. Organizers on a paid plan sign in through
// /admin (Cloudflare Access), exactly as before.
export default function Login() {
  const navigate = useNavigate();
  const [saved] = useState(savedFreeRound);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const link = parseScorecardLink(code);
    if (link) { navigate(link); return; }
    if (!code.trim()) { setError('Type your group code, or paste your scorecard link.'); return; }
    setBusy(true);
    try {
      const r = await api.groupLogin(code);
      saveFreeRound({ scorer_url: r.scorer_url, season_url: r.season_url, group: r.group });
      navigate(r.scorer_url);
    } catch (ex) {
      setError(ex.message || "We couldn't find that code.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container login-page" style={{ maxWidth: 520, margin: '0 auto', padding: '1.5rem 1rem 3rem' }}>
      <h1 style={{ fontSize: '1.5rem', margin: '0 0 1rem' }}>Log in</h1>

      <section className="card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
        <h2 style={{ fontSize: '1.1rem', margin: '0 0 0.5rem' }}>Golf group (Free)</h2>
        {saved && (
          <div className="fs-saved" style={{ marginBottom: '1rem' }}>
            <p style={{ margin: '0 0 0.5rem' }}>
              Welcome back{saved.players?.length ? `, ${saved.players.join(' & ')}` : ''}.
            </p>
            <a className="btn btn-primary" href={saved.scorer_url}>Keep scoring</a>{' '}
            {saved.leaderboard_url && <a className="btn btn-secondary" href={saved.leaderboard_url}>Leaderboard</a>}
            {saved.group_code && <p className="lp-book-fine" style={{ marginTop: '0.75rem' }}>Your group code: <strong>{saved.group_code}</strong></p>}
          </div>
        )}
        <form onSubmit={submit}>
          <label htmlFor="group-code" style={{ display: 'block', fontWeight: 600, marginBottom: '0.35rem' }}>
            {saved ? 'Another round? ' : ''}Enter your group code
          </label>
          <input
            id="group-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="maple-birdie-river-47"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck="false"
            maxLength={300}
            style={{ width: '100%', marginBottom: '0.5rem' }}
          />
          <p className="lp-book-fine" style={{ margin: '0 0 0.75rem' }}>You can also paste your scorecard link here. Free group codes stop working once the group is cleared, 72 hours after the last score.</p>
          {error && <div className="lp-book-error" role="alert">{error}</div>}
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Finding your round...' : 'Go to my round'}</button>
        </form>
        <p className="lp-book-fine" style={{ marginTop: '1rem' }}>
          No code yet? Open your scorecard and tap Get our group code. New here? <a href="/#book">Start a round free</a>.
        </p>
      </section>

      <section className="card" style={{ padding: '1.25rem' }}>
        <h2 style={{ fontSize: '1.1rem', margin: '0 0 0.5rem' }}>Outing and league organizers</h2>
        <p style={{ margin: '0 0 0.75rem' }}>Sign in with the email we set up for your outing or league.</p>
        <a className="btn btn-primary" href="/admin">Organizer sign-in</a>
      </section>
    </div>
  );
}
