// FL-99: any address we don't have. Most people here hold a broken scorecard
// link with a group waiting on the tee. Every way on from here loads the page
// afresh: when the server itself says there is nothing, App draws only this.
import React, { useState } from 'react';
import SiteFrame from '../components/SiteFrame.jsx';
import { Field } from '../components/FormBits.jsx';
import { findRound, loadFresh, noRoundWords } from '../lib/findRound.js';
import { START_PATH } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';

export default function NotFound() {
  usePageTitle('Page not found');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [noRound, setNoRound] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError(''); setNoRound(null); setBusy(true);
    const r = await findRound(code);
    setBusy(false);
    if (r.to) loadFresh(r);
    else if (r.noRound) setNoRound(r.noRound);
    else setError(r.error);
  };
  return (
    <SiteFrame>
      <section className="s-sec">
        <form className="s-form" onSubmit={submit} noValidate>
          <div className="s-head"><h1>That one’s out of bounds</h1>
            <p className="s-sub">We can’t find that page. If someone sent you a scorecard or leaderboard link, part of it may be missing.</p></div>
          <Field id="code" label="Have a group code?" value={code} onChange={(v) => { setCode(v); setError(''); }} error={error} placeholder="maple-birdie-river-47" autoCapitalize="none" autoComplete="off" spellCheck="false" maxLength={300} />
          {noRound && <p className="s-msg" role="status">{noRoundWords(noRound)}{noRound.season_url && <> <a href={noRound.season_url}>Open your season page</a></>}</p>}
          {noRound?.next && <button className="s-b" type="button" onClick={() => loadFresh(noRound.next)}>Start the next round</button>}
          <button className="s-b" type="submit" disabled={busy}>{busy ? 'Finding your round\u2026' : 'Go to our round'}</button>
          <a className="s-b s-o" href={START_PATH}>Start a free round</a>
          <p><a href="/">Go to the home page</a></p>
          <p className="s-fine">At an outing? Ask the organizer to send the link again.</p>
        </form>
      </section>
    </SiteFrame>
  );
}
