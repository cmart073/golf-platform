// FL-94: fairwayslive.com/start. Two names, one button, and nothing on the
// page but the round. A group that just booked Foursome, Crew or Trip pass
// starts here too, on the one-time link its booking left in this tab.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import FreeStart from '../components/FreeStart.jsx';
import RoundReady, { whoLine } from '../components/RoundReady.jsx';
import { roundToReturnTo, savedFreeRound } from '../lib/freeRound';
import { readHeldStart } from '../lib/heldStart';
import { usePageTitle } from '../lib/usePageTitle.js';
import { GROUP_PLANS } from '../../functions/_season.js';
import { START_TITLE } from '../../functions/_seo_pages.js';

function heading(held) {
  if (!held) return ['Who\u2019s playing?', 'Two names and you\u2019re off. Free, no email, no card.'];
  return ['You\u2019re in. Play today if you want.', held.plan === 'trip'
    ? 'Set up day one now, even if the trip is weeks away. Your week starts with your first score. I\u2019ll send one invoice for the trip.'
    : `Start your first ${held.name} round now. I\u2019ll send one invoice for the season.`];
}

export default function Start() {
  usePageTitle(START_TITLE);
  const [held, setHeld] = useState(() => {
    const h = readHeldStart();
    return h && { ...h, name: GROUP_PLANS[h.plan]?.name || h.name || 'group' };
  });
  const [round, setRound] = useState(null);
  // A round this phone already has, unless they came from it to start the next.
  const [saved, setSaved] = useState(() => (held || new URLSearchParams(window.location.search).get('again') === '1' ? null : roundToReturnTo(savedFreeRound())));
  useEffect(() => { window.scrollTo(0, 0); }, []);

  if (round) {
    const another = () => { setSaved(savedFreeRound()); setRound(null); window.scrollTo(0, 0); };
    return <SiteFrame><section className="s-sec"><RoundReady round={round} onAnother={round.held_until ? null : another} /></section></SiteFrame>;
  }
  const [title, sub] = heading(held);
  return (
    <SiteFrame>
      <section className="s-sec">
        <div className="s-form">
          <div className="s-head"><h1>{title}</h1><p className="s-sub">{sub}</p></div>
          {saved && (
            <p className="s-msg">Already playing? <a href={saved.scorer_url}>Keep scoring</a>{saved.players?.length ? ` (${whoLine(saved)})` : ''}</p>
          )}
          <FreeStart heldToken={held?.token || null} heldPlan={held?.plan || null} planName={held?.name || null}
            onReady={(r) => { setHeld(null); setRound(r); }} onFree={() => setHeld(null)} />
          {!held && (
            <>
              <p className="s-fine">First names are fine. Only people with the link can find the leaderboard. The round is deleted 72 hours after the last score, or 72 hours after you start it if nobody scores.</p>
              <p>More than four? <Link to="/pricing">Find your plan</Link></p>
            </>
          )}
        </div>
      </section>
    </SiteFrame>
  );
}
