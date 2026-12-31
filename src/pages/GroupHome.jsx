// FL-101: a golf group's own page, where its code leads. The round that's on
// comes first, and the big button follows the week.
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { usePageTitle } from '../lib/usePageTitle.js';
import { saveFreeRound } from '../lib/freeRound';
import { shortDate } from '../../functions/_pricing.js';
import { FreeExpired, FreeHeldLine } from '../components/FreeRetention.jsx';
import UpgradeRequest from '../components/UpgradeRequest.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { List, Row, copy, useAsk } from '../eventpage/ui.jsx';
import { count } from '../eventpage/helpers.js';
import { useGroup, knownCode } from '../group/useGroup.js';
import { holesIn, leaderLine, wonLine } from '../group/helpers.js';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import '../scorecard/scorecard.css';
import '../eventpage/eventpage.css';
import '../group/group.css';

export function GroupTrouble({ error, retry }) {
  if (error === 'expired') return <FreeExpired />;
  return (
    <div className="evp gh"><main className="ev-body">
      <h2>{error === 'away' ? 'No signal' : 'This link doesn\'t open a group'}</h2>
      <p className="ev-soft">{error === 'away' ? 'This page isn\'t on your phone yet. Your scorecard still works if you opened it before.' : error === 'gone' ? 'Check it again, or use your group code.' : error}</p>
      {error === 'away' ? <button type="button" className="sc-btn ev-small" onClick={retry}>Try again</button> : <Link className="sc-btn ev-small" to="/login">Use our group code</Link>}
    </main></div>
  );
}

const day = (d) => (d ? shortDate(d) : '');
const place = (r) => [day(r.date), r.course].filter(Boolean).join(', ');

export default function GroupHome() {
  useEffect(() => guardDoubleTaps(), []); // the next page comes up under the thumb
  const { token } = useParams();
  const { data, error, old, load } = useGroup(token);
  const { ask, asking } = useAsk();
  const [toast, setToast] = useState('');
  const [made, setMade] = useState(null);
  const [more, setMore] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  usePageTitle(data?.group?.name || 'Your group');
  if (!data) return error ? <GroupTrouble error={error} retry={load} /> : <div className="page-shell"><div className="loading">Loading...</div></div>;

  const { group, plan, now, past, season, start } = data;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 2500); };
  const live = now?.status === 'live';
  const free = plan.id === 'group_free';
  const code = made || knownCode(group.slug);
  const last = past[0];
  const startUrl = `/group/${token}/start`;

  const sendCode = async () => {
    const text = `Our group code for ${group.name}: ${code}. Type it at ${window.location.origin}/login`;
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
    copy(text, say, 'Copied. Paste it in your group chat.');
  };
  const makeCode = async () => {
    if (!free && !await ask({ title: 'Make a group code?', yes: 'Make a code', body: <p>If your group already has a code, that one stops working. The new one shows on this phone.</p> })) return;
    try {
      const r = await api.matchGroupCode(token);
      setMade(r.group_code);
      saveFreeRound({ scorer_url: data.key || `/match/${token}`, season_url: `/o/${group.slug}/season`, leaderboard_url: now?.leaderboard_url, players: undefined, group: group.name, group_code: r.group_code });
    } catch (e) { say(e.status ? e.message : 'No signal. Try again in a moment.'); }
  };

  const shown = more ? past : past.slice(0, 5);
  const lead = live ? leaderLine(now) : '';
  return (
    <div className="evp gh">
      <header className="ev-top gh-top"><div><h1>{group.name}</h1><p>{plan.name}</p></div></header>
      <main className="ev-body">
        {old && <div className="ev-warn" role="status"><b>No signal</b><p>This is the copy on your phone. You can still keep scoring.</p></div>}
        {data.free_held_until && <FreeHeldLine until={data.free_held_until} />}
        {now ? (
          <section className={`gh-now${live ? ' live' : ''}`} aria-label={live ? 'On now' : 'Up next'}>
            <div><b>{now.day ? `Day ${now.day}${live ? ' is on' : ' is next'}` : live ? 'On now' : 'Up next'}</b>{live && <span>{holesIn(now)} of {now.holes} holes</span>}</div>
            <p>{[now.course || now.name, live ? null : day(now.date)].filter(Boolean).join(', ')}.{lead ? ` ${lead}.` : ''}</p>
          </section>
        ) : last ? <><h2>{wonLine(last)}</h2><p className="ev-soft">{place(last)}</p></> : <h2>No round on</h2>}

        {season && <><h3>Season</h3><List><Row title="Season table" note={season.top.length ? season.top.map((p) => `${p.name} ${p.points}`).join(', ') : 'Fills in after your first round'} to={season.url} /></List></>}
        {past.length > 0 && (
          <><h3>{plan.trip ? 'Days played' : 'Past rounds'}</h3>
            <List>
              {shown.map((r) => <Row key={r.slug} title={place(r) || r.name} note={wonLine(r)} to={r.results_url} />)}
              {past.length > shown.length && <Row title={`${count(past.length - shown.length, 'more round')}`} onClick={() => setMore(true)} />}
            </List></>
        )}
        <h3>Your group</h3>
        <List>
          {code ? <Row title="Group code" note={code} end="Send" onClick={sendCode} /> : <Row title="Group code" note="Opens this page on any phone" end="Get one" onClick={makeCode} />}
          {live && start && <Row title="Start another round" to={startUrl} />}
          {free && !data.free_held_until && <Row title="Keep this group" note="Free rounds go 72 hours after the last score" onClick={() => setUpgrading(true)} />}
        </List>
        {upgrading && <UpgradeRequest orgSlug={group.slug} groupName={group.name} onClose={() => setUpgrading(false)} />}
        <HelpLine />
      </main>
      <div className="ev-dock">
        {now ? <Link className="sc-btn" to={now.scorer_url}>{live ? 'Keep scoring' : 'Open the scorecard'}</Link>
          : start ? <Link className="sc-btn" to={startUrl}>Start the next round</Link>
            : plan.trip ? <Link className="sc-btn" to={data.key || `/match/${token}`}>Open the last day</Link>
              : <a className="sc-btn" href="/?plan=free&again=1#book">Start a new free round</a>}
      </div>
      {asking}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
