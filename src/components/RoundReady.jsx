// FL-94: what a group sees once its round is live: the scorecard, the board
// for the group chat, and the code that gets them back, all in the open.
import React, { useEffect, useRef, useState } from 'react';
import UpgradeRequest from './UpgradeRequest.jsx';
import { orgSlugFromLinks } from '../lib/freeRound';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { GROUP_PLANS } from '../../functions/_season.js';
import { FREE_UNTIL } from '../lib/freeKeep.js';
import '../styles/season.css';

const absolute = (path) => window.location.origin + path;

// "Mike, Dave", or a count when that would run long.
export function whoLine(r) {
  if (Array.isArray(r?.teams) && r.teams.length) return `${r.teams.length} teams`;
  const p = Array.isArray(r?.players) ? r.players : [];
  return p.length > 4 ? `${p.length} players` : p.join(', ');
}

// Says "Copied" for two seconds, or what to do when the phone won't copy.
function CopyButton({ text, children, className, blocked = 'Your phone won\u2019t copy it. Press and hold to select it.' }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaid('Copied'); setTimeout(() => setSaid(''), 2000); } catch { setSaid(blocked); }
  };
  return <button type="button" className={className} onClick={copy}>{said || children}</button>;
}

function ShareBoard({ path }) {
  const [said, setSaid] = useState('');
  const url = absolute(path);
  const send = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: 'Our round on Fairways Live', url }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); setSaid('Link copied. Paste it in the group chat.'); setTimeout(() => setSaid(''), 3000); } catch { window.location.assign(path); }
  };
  return <button type="button" className="s-b s-o" onClick={send}>{said || 'Text the leaderboard to the group'}</button>;
}

function Kept({ round }) {
  const [asking, setAsking] = useState(false);
  if (round.held_until) {
    return (
      <div className="s-card">
        <h2>Your rounds are kept</h2>
        <p>{round.plan === 'trip'
          ? 'When Day 1 is done, tap Finish round and start Day 2 from the same scorecard. Your week starts with your first score. I\u2019ll send one invoice for the trip.'
          : 'When you\u2019re done, tap Finish round. Next time, tap Rematch on the same scorecard. I\u2019ll send one invoice for the season.'}</p>
      </div>
    );
  }
  const org = orgSlugFromLinks(round);
  const { name, price } = GROUP_PLANS.foursome;
  return (
    <div className="s-card">
      <h2>Want to keep this one?</h2>
      <p>Free rounds are deleted {FREE_UNTIL}. {name} keeps every round, and who beat who, for ${price} a season.</p>
      {/* This very round's group: a new booking would leave it behind. */}
      {org && !asking && <button type="button" className="s-b s-o s-sm" onClick={() => setAsking(true)}>Keep our rounds</button>}
      {asking && <UpgradeRequest orgSlug={org} groupName="your group" onClose={() => setAsking(false)} />}
    </div>
  );
}

export default function RoundReady({ round, onAnother = null }) {
  const head = useRef(null);
  useEffect(() => { window.scrollTo(0, 0); head.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="s-form">
      <div className="s-head">
        <h1 ref={head} tabIndex={-1}>You’re on the tee</h1>
        <p className="s-sub">{whoLine(round)}. Your round is live.</p>
      </div>
      {round.first_sides && <p className="s-msg" role="status">Your first try had gone through, so this round has what you picked then for who plays together. You can change that on the scorecard.</p>}
      {round.first_names && (
        <p className="s-msg" role="status">Your first try had gone through, so this round has the names you typed then.{' '}
          {round.plan === 'trip' ? <>Want others? Write to <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</>
            : <>Want others? <a href={round.scorer_url.replace('/match/', '/group/')}>Start a new one from your group’s page</a>.</>}</p>
      )}
      <a className="s-b" href={round.scorer_url}>Open the scorecard</a>
      <ShareBoard path={round.leaderboard_url} />
      {round.group_code && (
        <div className="s-card">
          <h2>Your group code</h2>
          <p className="s-code">{round.group_code}</p>
          <p>It gets you back to the round from any phone, on My round at the top. Take a screenshot, and keep it in the group.</p>
          <CopyButton text={round.group_code} className="s-b s-o s-sm">Copy the code</CopyButton>
        </div>
      )}
      <Kept round={round} />
      <p className="s-fine">Anyone with the scorecard link can enter scores, so keep that one in the group. <CopyButton text={absolute(round.scorer_url)} className="s-t" blocked="Open the scorecard and copy its address.">Copy the scorecard link</CopyButton></p>
      {onAnother && <p className="s-fine">Not your group? <button type="button" className="s-t" onClick={onAnother}>Start another round</button></p>}
    </div>
  );
}
