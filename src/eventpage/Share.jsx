// FL-100: everything you hand to someone else, by who gets it.
import React, { useState } from 'react';
import { AREA } from '../area.js';
import { api } from '../api';
import EmbedCard from '../components/EmbedCard.jsx';
import { notSent } from '../components/event/useEvent.js';
import { resultsPath } from '../lib/recap.js';
import { List, Row, copy } from './ui.jsx';
import { count, isShotgun, listNames, needs, scoringLinks } from './helpers.js';

export default function Share(p) {
  const { event, org, teams, tab, single, solo, holesOn, publicBase, origin, showToast, load, sure, ask, lbVisible, setBoard } = p;
  const [open, setOpen] = useState(null);
  const flip = (k) => () => setOpen(open === k ? null : k);
  const noHole = isShotgun(event) && holesOn ? teams.filter((t) => needs(event, t).includes('hole')) : [];
  const noNames = teams.filter((t) => needs(event, t).includes('names'));
  const scorer = event.scorer_token && `${origin}/match/${event.scorer_token}`;
  const newScorer = async () => {
    if (!(await ask({ title: 'Make a new scorer link?', yes: 'Make a new link', body: <p>The link you have now stops working right away.</p> }))) return;
    try { await sure(() => api.regenScorerToken(event.id), (d) => d.event.scorer_token !== event.scorer_token); showToast('New scorer link made'); await load(); } catch (e) { showToast(notSent(e)); }
  };
  const ends = event.token_expires_at && new Date(event.token_expires_at);
  const signs = `${AREA}/event/${event.id}/qr-pack`;
  return (
    <>
      <h2>Share and print</h2>
      {noHole.length > 0 && (
        <div className="ev-warn"><b>Set {count(noHole.length, 'starting hole')} before you print</b>
          <p>The {noHole.length === 1 ? 'sign' : 'signs'} for {listNames(noHole.map((t) => t.team_name))} would say Hole 1.</p>
          <a className="sc-btn out ev-small" href={tab('teams')} onClick={(e) => { e.preventDefault(); p.go(tab('teams')); }}>Set the holes</a></div>
      )}
      <div className="ev-two">
        <div>
          <h3>{solo ? 'For the players' : 'For the teams'}</h3>
          <List>
            <Row title="Cart signs and cards" note={teams.length ? `${count(teams.length, 'sign')}, and one for the clubhouse` : 'After you add teams'} to={signs} />
            {single && scorer && (
              <Row title="Scorer link" note={ends ? `${ends < new Date() ? 'Stopped' : 'Works until'} ${ends.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'One link for the whole group'} open={open === 'scorer'} onClick={flip('scorer')}>
                <div className="ev-btns">
                  <button type="button" className="sc-btn ev-small" onClick={() => copy(scorer, showToast, 'Scorer link copied')}>Copy the link</button>
                  <a className="sc-btn out ev-small" href={scorer} target="_blank" rel="noopener noreferrer">Open the scorer card</a>
                  <button type="button" className="sc-btn out ev-small" onClick={newScorer}>Make a new link</button>
                </div>
              </Row>
            )}
            {!single && teams.length > 0 && <Row title="All scoring links" note="One line a team, to paste in an email or text" end="Copy" onClick={() => copy(scoringLinks(teams, origin), showToast, `${count(teams.length, 'link')} copied`)} />}
            {single && teams.length > 1 && <Row title="Groups with their own link" note="Split the round, then copy each group's link" to={tab('teams')} />}
            {!solo && noNames.length > 0 && p.plan?.id !== 'group_free' && <Row title="Names links" note={`${count(noNames.length, 'team')} still ${noNames.length === 1 ? 'has' : 'have'} names to add`} to={tab('teams')} />}
          </List>
        </div>
        <div>
          <h3>For everyone watching</h3>
          {publicBase && (
            <List>
              <Row title="Leaderboard link" note={lbVisible ? 'Safe to post anywhere' : 'Hidden right now, so the link shows nothing'} end="Copy" onClick={() => copy(`${publicBase}/leaderboard`, showToast, 'Leaderboard link copied')} />
              <Row title={lbVisible ? 'The leaderboard is showing' : 'The leaderboard is hidden'} end={lbVisible ? 'Hide' : 'Show'} onClick={() => setBoard(!lbVisible)} />
              <Row title="See the leaderboard" href={`${publicBase}/leaderboard`} target="_blank" rel="noopener noreferrer" />
              <Row title="TV board" note="Open it on the clubhouse TV" href={`${publicBase}/tv`} target="_blank" rel="noopener noreferrer" />
              {org && <Row title="On your own website" note="A bit of code to paste" open={open === 'embed'} onClick={flip('embed')}><EmbedCard orgSlug={org.slug} eventSlug={event.slug} /></Row>}
            </List>
          )}
          <h3>Afterwards</h3>
          <List>
            {event.status === 'completed' && org && <Row title="Results page" end="Copy" onClick={() => copy(`${origin}${resultsPath(org.slug, event.slug)}`, showToast, 'Results link copied')} />}
            <Row title="Print or save as PDF" to={`${AREA}/event/${event.id}/print`} />
            <Row title="Spreadsheet of scores" href={`${AREA}/api/events/${event.id}/export?format=csv`} />
          </List>
        </div>
      </div>
      <div className="ev-dock"><a className={`sc-btn${noHole.length || !teams.length ? ' out' : ''}`} href={signs} onClick={(e) => { e.preventDefault(); p.go(signs); }}>Print the signs</a></div>
    </>
  );
}
