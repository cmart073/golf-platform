// FL-101: a golf group's own page, where its code leads. The round that's on
// comes first, and the big button follows the week.
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { usePageTitle } from '../lib/usePageTitle.js';
import { saveFreeRound } from '../lib/freeRound';
import { START_AGAIN } from '../lib/startLinks.js';
import { shortDate } from '../../functions/_pricing.js';
import { FreeExpired, FreeHeldLine } from '../components/FreeRetention.jsx';
import UpgradeRequest from '../components/UpgradeRequest.jsx';
import HelpLine from '../components/HelpLine.jsx';
import { List, Row, copy, useAsk } from '../eventpage/ui.jsx';
import { count, listNames } from '../eventpage/helpers.js';
import { rowsFor } from '../offline/outbox.js';
import { useGroup, keepRound, knownCode, forgetRound } from '../group/useGroup.js';
import { gameNames, holesIn, isEmpty, isLate, leaderLine, wonLine } from '../group/helpers.js';
import { guardDoubleTaps } from '../scorecard/doubleTap.js';
import '../scorecard/scorecard.css';
import '../eventpage/eventpage.css';
import '../group/group.css';

export function GroupTrouble({ error, retry }) {
  if (error === 'expired') return <FreeExpired />;
  return (
    <div className="evp gh"><main className="ev-body">
      <h2>{error === 'away' ? 'No signal' : error === 'server' ? 'Something went wrong on our side' : 'This link doesn\'t open a group'}</h2>
      <p className="ev-soft">{error === 'away' ? 'This page isn\'t on your phone yet. Your scorecard still works if you opened it before.' : error === 'server' ? 'Your link is fine, and so are your scores. Try again in a moment.' : error === 'gone' ? 'Check it again, or use your group code.' : error}</p>
      {error === 'away' || error === 'server' ? <button type="button" className="sc-btn ev-small" onClick={retry}>Try again</button> : <Link className="sc-btn ev-small" to="/login">Use our group code</Link>}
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

  const { group, plan, on, aside = [], past, season, start } = data; // a copy kept on the phone may have no aside
  const now = on[0]; // the round this phone came from, when it's on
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
    if (!await ask({ title: 'Make a group code?', yes: 'Make a code', body: <p>If your group already has a code, that one stops working. The new one shows on this phone.</p> })) return;
    try {
      const r = await api.matchGroupCode(token);
      setMade(r.group_code);
      saveFreeRound({ scorer_url: data.key || `/match/${token}`, season_url: `/o/${group.slug}/season`, leaderboard_url: now?.leaderboard_url, players: undefined, group: group.name, group_code: r.group_code });
    } catch (e) { say(e.status ? e.message : 'No signal. Try again in a moment.'); }
  };

  // The wrong game, or the wrong day: a round nobody scored on can go. Its card
  // can't finish it, and it would stay on top of the page (Review Guy's find).
  const takeOff = async (r) => {
    const card = r.scorer_url.split('/').pop();
    if ((await rowsFor({ token: card, group: true })).length) { say('A score for it is still on this phone. Open its scorecard first.'); return; }
    if (!await ask({ title: 'Take this round off?', yes: 'Take it off', doing: 'Taking it off...', no: 'Keep it',
      body: <p>{gameNames(r.games)}, {listNames(r.teams.map((t) => t.name), 4)}. Nobody has a score on it. If somebody is scoring it with no signal, keep it.</p> })) return;
    let why = '';
    try { await api.matchRound(card, 'take_off'); } catch (e) { why = e.fromServer ? e.message : 'No signal. Try again in a moment.'; }
    const now = await load(); // an answer can get lost on the way: go by what the server has
    const off = now?.fresh ? ![...now.data.on, ...(now.data.aside || [])].some((x) => x.scorer_url === r.scorer_url) : !why;
    if (off) forgetRound(group.slug, r.scorer_url, now?.data);
    ask(null); say(off ? 'Round taken off' : why);
  };
  const mayTakeOff = (r) => !old && !plan.trip && (start || on.length > 1 || aside.includes(r)) && isEmpty(r);

  const shown = more ? past : past.slice(0, 5);
  const leadOf = (r) => { const w = r.status === 'live' ? leaderLine(r) : ''; return w ? ` ${w}.` : ''; };
  const titleOf = (r) => (!live ? 'Up next' : isLate(r, data.today) && !isEmpty(r) ? 'Not finished' : 'On now');
  const who = (r) => listNames(r.teams.map((t) => t.name), 4) || r.name;
  return (
    <div className="evp gh">
      <header className="ev-top gh-top"><div><h1>{group.name}</h1><p>{plan.name}</p></div></header>
      <main className="ev-body">
        {old && <div className="ev-warn" role="status"><b>No signal</b><p>This is the copy on your phone. You can still keep scoring.</p></div>}
        {data.free_held_until && <FreeHeldLine until={data.free_held_until} />}
        {now ? on.map((r) => (
          <section key={r.scorer_url} className={`gh-now${live ? ' live' : ''}`} aria-label={`${titleOf(r)}${on.length > 1 ? `: ${who(r)}` : ''}`}>
            <div><b>{on.length > 1 ? who(r) : r.day ? `Day ${r.day}${live ? ' is on' : ' is next'}` : titleOf(r)}</b>{live && <span>{holesIn(r)} of {r.holes} holes</span>}</div>
            <p>{[on.length > 1 && r.day ? `Day ${r.day}` : null, r.course || r.name, on.length > 1 ? gameNames(r.games) : null, live && on.length === 1 && !isLate(r, data.today) ? null : day(r.date)].filter(Boolean).join(', ')}.{leadOf(r)}</p>
            {on.length > 1 && <Link className="sc-btn" to={r.scorer_url} aria-label={`Keep scoring: ${who(r)}`} onClick={() => keepRound(group.slug, r, r.teams.map((t) => t.name))}>Keep scoring</Link>}
            {mayTakeOff(r) && <button type="button" className="gh-text" onClick={() => takeOff(r)}>Started by mistake? Take it off</button>}
          </section>
        ))
          : last ? <><h2>{wonLine(last)}</h2><p className="ev-soft">{place(last)}</p></> : <h2>No round on</h2>}

        {aside.map((r) => (
          <section key={r.scorer_url} className="gh-now" aria-label="Not started yet">
            <div><b>Not started yet</b></div>
            <p>{[gameNames(r.games), day(r.date), r.course].filter(Boolean).join(', ')}. {who(r)}.</p>
            <Link className="gh-text" to={r.scorer_url} onClick={() => keepRound(group.slug, r, r.teams.map((t) => t.name))}>Open its scorecard</Link>
            {mayTakeOff(r) && <button type="button" className="gh-text" onClick={() => takeOff(r)}>Started by mistake? Take it off</button>}
          </section>
        ))}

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
          {now && start && <Row title="Start another round" to={startUrl} />}
          {free && !data.free_held_until && <Row title="Keep this group" note="Free rounds go 72 hours after the last score, or after the start if nobody scores" onClick={() => setUpgrading(true)} />}
        </List>
        {upgrading && <UpgradeRequest orgSlug={group.slug} groupName={group.name} onClose={() => setUpgrading(false)} />}
        <HelpLine />
      </main>
      {on.length < 2 && <div className="ev-dock">
        {now ? <Link className="sc-btn" to={now.scorer_url} onClick={() => keepRound(group.slug, now, now.teams.map((t) => t.name))}>{live ? 'Keep scoring' : 'Open the scorecard'}</Link>
          : start ? <Link className="sc-btn" to={startUrl}>Start the next round</Link>
            : plan.trip ? <Link className="sc-btn" to={data.key || `/match/${token}`}>Open the last day</Link>
              : <a className="sc-btn" href={START_AGAIN}>Start a new free round</a>}
      </div>}
      {asking}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
