import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { savedFreeRound, saveFreeRound, parseScorecardLink } from '../lib/freeRound';
import { START_PATH } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { MANAGE_PATH } from '../../functions/_areas.js';
import '../scorecard/scorecard.css';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import '../eventpage/eventpage.css';
import '../group/group.css';

// FL-14, FL-101: one way in for everyone, asked in plain words. Players have
// no account: their group code opens the group's page, and a pasted scorecard
// link opens that card. Whoever runs an event signs in with an email at
// /manage (Cloudflare Access). A round this phone knows comes first.
export default function Login() {
  useEffect(() => guardDoubleTaps(), []); // the next page comes up under the thumb
  usePageTitle('Log in');
  const navigate = useNavigate();
  const [saved] = useState(savedFreeRound);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noRound, setNoRound] = useState(null); // FL-52: paid group, no scorer round

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setNoRound(null);
    const link = parseScorecardLink(code);
    if (link) { navigate(link); return; }
    if (!code.trim()) { setError('Type your group code, or paste your scorecard link.'); return; }
    setBusy(true);
    try {
      const tidy = code.trim().toLowerCase().replace(/[\s_]+/g, '-'); // kept the way it was handed out
      const r = await api.groupLogin(code);
      if (!r.scorer_url) {
        const first = { code: tidy, group: r.group, slug: r.season_url?.split('/')[2], start: r.start };
        if (r.can_start && !r.ended) { navigate('/group/new', { state: first }); return; }
        setNoRound({ group: r.group, season_url: r.season_url, ended: r.ended, next: r.can_start ? first : null });
        return;
      }
      // FL-86: this phone may have played with another group before; its
      // code, names and board must not show on this one's card.
      saveFreeRound({ scorer_url: r.scorer_url, season_url: r.season_url, group: r.group, group_code: tidy, leaderboard_url: undefined, players: undefined });
      navigate(r.scorer_url.replace('/match/', '/group/'));
    } catch (ex) {
      setError(ex.status ? ex.message : 'No signal. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const who = saved?.group || saved?.players?.join(' & ');
  return (
    <div className="evp gh gh-door">
      <main className="ev-body">
        <h1>{saved ? 'Welcome back' : 'Welcome'}</h1>
        {saved ? (
          <>
            <section className="gh-now live" aria-label="Your round">
              <b>{who || 'Your round'}</b>
              <p><Link className="sc-btn" to={saved.scorer_url}>Keep scoring</Link></p>
              <p className="gh-links"><Link to={saved.scorer_url.replace('/match/', '/group/')}>Group page</Link>{saved.leaderboard_url && <Link to={saved.leaderboard_url}>Leaderboard</Link>}</p>
              {saved.group_code && <p className="ev-soft">Group code: <strong>{saved.group_code}</strong></p>}
            </section>
            <h3>Or another round</h3>
          </>
        ) : <h3>I'm playing</h3>}
        <form onSubmit={submit} noValidate>
          <label className={`ev-field${error ? ' bad' : ''}`} htmlFor="group-code">Your group code</label>
          <input id="group-code" className="gh-code" value={code} onChange={(e) => { setCode(e.target.value); setError(''); }} placeholder="maple-birdie-river-47"
            autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck="false" maxLength={300} aria-invalid={!!error} aria-describedby="group-code-help" />
          <div id="group-code-help">
            {error ? <p className="ev-err" role="alert">{error}</p> : <p className="ev-soft">You can paste your scorecard link here too.</p>}
          </div>
          {noRound && (
            <div className="gh-now" role="status">
              <p>Found {noRound.group || 'your group'}. {noRound.next ? "Your organizer has ended the links of your last round. You can start the next one." : noRound.ended ? "Your organizer has ended the links. Ask them for today's scorecard link." : "There's no group scorecard open right now. Ask your organizer for today's scorecard link."}</p>
              {noRound.next && <Link className="sc-btn ev-small" to="/group/new" state={noRound.next}>Start the next round</Link>}
              {noRound.season_url && <Link className="sc-btn out ev-small" to={noRound.season_url}>Open your season page</Link>}
            </div>
          )}
          <button className={`sc-btn${saved ? ' out' : ''}`} type="submit" disabled={busy}>{busy ? 'Finding your rounds…' : 'Find my rounds'}</button>
        </form>
        <p className="ev-soft gh-new">No code yet? Open your scorecard and tap Get our group code. New here? <a href={START_PATH}>Start a round free</a>. Free group codes stop working 72 hours after your last score.</p>

        <h3 className="gh-second">I'm running it</h3>
        <p className="ev-soft">Outings, courses and leagues. We email you a code, so there's no password.</p>
        <a className="sc-btn out" href={MANAGE_PATH}>Organizer sign-in</a>
      </main>
    </div>
  );
}
