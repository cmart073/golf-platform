// FL-100: the first tab. A short to-do list before the day, who's playing
// and who isn't during play, and the results afterwards.
import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { AREA } from '../area.js';
import { api } from '../api';
import AnnouncementSection from '../components/AnnouncementSection.jsx';
import PlanLimitNote from '../components/PlanLimitNote.jsx';
import RematchCard from '../components/RematchCard.jsx';
import { notSent } from '../components/event/useEvent.js';
import GameStandings from '../components/event/GameStandings.jsx';
import { TallyView } from '../components/PointsTally.jsx';
import { byPoints, noPlaceNote, resultsPath, standings } from '../lib/recap.js';
import { boardText, sideLines } from '../lib/gameView.js';
import SideResult from '../components/SideResult.jsx';
import { finishWords } from '../lib/blankWords.js';
import { List, Row, Sheet, copy } from './ui.jsx';
import { count, isShotgun, listNames, needs, parText, progress } from './helpers.js';

export default function Overview(p) {
  const { event } = p;
  const [limitError, setLimitError] = useState(null); // FL-56
  const move = async (status, said) => {
    setLimitError(null);
    try { await p.sure(() => api.updateStatus(event.id, status), (d) => d.event.status === status); p.showToast(said); await p.load(); return true; }
    catch (e) { if (e.planLimit) setLimitError(e); else p.showToast(notSent(e)); return false; }
  };
  const Phase = event.status === 'live' ? Playing : event.status === 'completed' ? Done : Ready;
  return (
    <>
      <PlanLimitNote error={limitError} orgId={event.org_id || null} orgName={p.org?.name || ''} className="plan-limit-note" />
      <Phase {...p} move={move} />
    </>
  );
}

// ── Before the day ──
function Ready(p) {
  const { event, teams, holes, totalPar, tab, readyErrors, readiness, single, solo, move, ask, load, holesOn } = p;
  const [note, setNote] = useState(false);
  const noHole = teams.filter((t) => needs(event, t).includes('hole'));
  const parErrors = readyErrors.filter((e) => e.step === 'basics');
  const allFour = holes.every((h) => h.par === 4);
  const items = [
    { title: 'Course and pars', to: tab('settings', { open: 'holes' }), mark: parErrors.length || allFour ? 'w' : 'y',
      note: parErrors[0]?.message || (allFour ? 'Every hole says par 4. Check them against the card.' : `Par ${totalPar}, ${holes.length} holes`) },
    { title: solo ? 'Players' : 'Teams', to: tab('teams'), mark: teams.length ? 'y' : '', note: teams.length ? (solo ? count(teams.length, 'player') : `${count(teams.length, 'team')}, ${count(teams.reduce((n, t) => n + (t.players || []).length, 0), 'player')}`) : 'None yet' },
  ];
  if (isShotgun(event) && holesOn) {
    items.push({ title: 'Starting holes', to: tab('teams'), mark: !teams.length ? '' : noHole.length ? 'w' : 'y',
      note: !teams.length ? 'After you add teams' : noHole.length ? `${count(noHole.length, 'team has', 'teams have')} no hole. Their signs would say Hole 1.` : `All ${teams.length} set` });
  }
  const ready = items.filter((i) => i.mark === 'y').length;
  // What else the setup check found, once each.
  const said = new Set([...parErrors.map((e) => e.message), ...(teams.length ? [] : readyErrors.filter((e) => e.step === 'roster').map((e) => e.message))]);
  const others = [...readyErrors, ...readiness.warnings].filter((e) => !said.has(e.message) && !(e.step === 'roster' && !teams.length) && !(e.step === 'start' && noHole.length));

  const open = async () => {
    const wrong = [...readyErrors.map((e) => e.message), ...(noHole.length && teams.length ? [`${count(noHole.length, 'team has', 'teams have')} no starting hole.`] : [])];
    const ok = await ask({
      title: 'Open scoring?',
      yes: 'Open it now', no: 'Not yet',
      body: (
        <>
          <p>{single ? 'Anyone with the scorer link can enter scores.' : `${teams.length ? `All ${count(teams.length, 'team')}` : 'Teams'} can enter scores from their links and signs.`}
            {p.lbVisible ? ' The leaderboard is public.' : ' The leaderboard stays hidden until you show it.'}</p>
          {wrong.length > 0 && <div className="ev-warn"><b>Not finished yet</b>{wrong.map((w) => <p key={w}>{w}</p>)}<p>You can still open it.</p></div>}
        </>
      ),
    });
    if (ok) move('live', 'Scoring is open');
  };

  return (
    <>
      <h2>{ready === items.length ? 'Ready to go' : `${ready} of ${items.length} ready`}</h2>
      <p className="ev-soft">{ready === items.length ? 'On the day, come back here and open scoring.' : 'Nobody can score until you open it.'}</p>
      <List>
        {items.map((i) => <Row key={i.title} {...i} />)}
        <Row title="Signs and links" to={tab('share')} mark="" note={noHole.length && holesOn ? 'Print after the holes are set' : 'Print the signs, or copy the links'} />
      </List>
      {others.length > 0 && <div className="ev-warn"><b>Worth a look</b>{others.map((o) => <p key={o.message}>{o.message}</p>)}</div>}
      <List>
        <Row title="A message for everyone" note={event.announcement ? `"${event.announcement}"` : 'Shows on every phone and the TV'} open={note} onClick={() => setNote(!note)}>
          <AnnouncementSection eventId={event.id} announcement={event.announcement || ''} updatedAt={event.announcement_updated_at || null} onUpdate={load} />
        </Row>
      </List>
      <div className="ev-dock"><button type="button" className={`sc-btn${ready === items.length ? '' : ' out'}`} onClick={open}>Open scoring</button></div>
    </>
  );
}

// ── On the day ──
function Playing(p) {
  const { event, teams, holes, tab, single, solo, move, ask, load, origin, showToast, setBoard, lbVisible, gameResults, tally, blanks } = p;
  const [sign, setSign] = useState(null);
  const at = teams.map((team) => ({ team, ...progress(team, holes) }));
  const none = at.filter((x) => !x.entered);
  const out = at.filter((x) => x.entered && !x.done && !x.submitted);
  const inn = at.filter((x) => x.submitted || x.done);
  const late = teams.length > 0 && inn.length >= teams.length * 0.6; // most cards are in
  const who = solo ? 'player' : 'team';
  const startNote = (t) => (t.starting_hole ? `Starts on hole ${t.starting_hole}` : 'No starting hole');
  const far = (x) => (x.entered ? `${x.entered} of ${holes.length} holes in` : 'No score yet');

  const finish = async () => {
    const still = [...out, ...none];
    const lost = finishWords(blanks || {}); const few = still.length > 4 ? 3 : 4; // what finishing decides
    const ok = await ask({
      title: still.length ? `${count(still.length, `${who} is`, `${who}s are`)} still out` : 'Finish the event?',
      yes: still.length ? 'Finish anyway' : 'Finish the event', no: still.length ? 'Wait for them' : 'Not yet', danger: still.length > 0,
      body: (
        <>
          {still.length > 0 && <List>{still.slice(0, few).map((x) => <Row key={x.team.id} title={x.team.team_name} note={far(x)} />)}{still.length > few && <Row title={`${still.length - few} more`} />}</List>}
          {lost.map((l) => <p key={l}>{l}</p>)}
          <p>{still.length ? "If you finish now, they can't add their last holes." : 'Scores lock and the results go up.'} You can open it again.</p>
        </>
      ),
    });
    if (ok) move('completed', 'The event is finished');
  };

  return (
    <>
      <h2>{late ? `${inn.length} of ${teams.length} cards are in` : `${teams.length - none.length} of ${count(teams.length, who)} ${teams.length === 1 ? 'is' : 'are'} scoring`}</h2>
      <div className="ev-two">
        <div>
          {none.length > 0 && (
            <>
              <h3>No score yet ({none.length})</h3>
              <List>{none.map(({ team }) => (single
                ? <Row key={team.id} title={team.team_name} to={tab('teams', { team: team.id })} />
                : <Row key={team.id} title={team.team_name} note={isShotgun(event) ? startNote(team) : undefined} end="Show sign" onClick={() => setSign(team)} />))}</List>
            </>
          )}
          {out.length > 0 && (
            <>
              <h3>{late ? 'Still out' : 'Playing'} ({out.length})</h3>
              <List>{out.map((x) => <Row key={x.team.id} title={x.team.team_name} note={far(x)} to={tab('teams', { team: x.team.id })} />)}</List>
            </>
          )}
          <AnnouncementSection eventId={event.id} announcement={event.announcement || ''} updatedAt={event.announcement_updated_at || null} onUpdate={load} />
        </div>
        <div>
          <Leaders {...p} title="Leaders right now" />
          <List>
            <Row title="Fix a score" note={`Pick the ${who}, then the hole`} to={tab('teams')} />
            <Row title={lbVisible ? 'The leaderboard is showing' : 'The leaderboard is hidden'} note={lbVisible ? 'Hide it for the finish' : 'Show it to everyone'} end={lbVisible ? 'Hide' : 'Show'} onClick={() => setBoard(!lbVisible)} />
          </List>
          <SideGames gameResults={gameResults} tally={tally} event={event} />
        </div>
      </div>
      <div className="ev-dock"><button type="button" className={`sc-btn${late ? '' : ' out'}`} onClick={finish}>Finish the event</button></div>
      {sign && (
        <Sheet label={`Sign for ${sign.team_name}`} onClose={() => setSign(null)}>
          <div className="ev-sign">
            <div className="sc-sheet-title">{sign.team_name}</div>
            {sign.players?.length > 0 && <p>{sign.players.join(', ')}</p>}
            {sign.starting_hole && <p><b>Start on hole {sign.starting_hole}</b></p>}
            <QRCodeSVG value={`${origin}/score/${sign.access_token}`} size={220} level="M" includeMargin />
            <p className="ev-soft">Scan to enter your scores</p>
          </div>
          <div className="sc-sheet-actions">
            <button type="button" className="sc-btn" onClick={() => copy(`${origin}/score/${sign.access_token}`, showToast, 'Link copied')}>Copy their link</button>
            <button type="button" className="sc-btn out" onClick={() => setSign(null)}>Close</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

// ── Afterwards ──
function Done(p) {
  const { event, org, plan, origin, tab, move, ask, showToast, sponsors, gameResults, tally, lbVisible, setBoard } = p;
  const url = org && `${origin}${resultsPath(org.slug, event.slug)}`;
  const reopen = async () => {
    if (await ask({ title: 'Open scoring again?', yes: 'Open it again', body: <p>Teams can change their scores until you finish it again. The results page goes back to a live leaderboard.</p> })) move('live', 'Scoring is open again');
  };
  return (
    <>
      <Leaders {...p} title="Results" win />
      <div className="ev-two">
        <div>
          <h3>Pass it on</h3>
          <List>
            {url && <Row title="Results page" note={lbVisible ? 'Winners and side games' : 'Hidden until you show the leaderboard'} end="Copy" onClick={() => copy(url, showToast, 'Results link copied')} />}
            {!lbVisible && <Row title="The leaderboard is hidden" note="Show it, so people can open the results" end="Show" onClick={() => setBoard(true)} />}
            {url && <Row title="Open the results page" href={url} target="_blank" rel="noopener noreferrer" />}
            <Row title="Print or save as PDF" to={`${AREA}/event/${event.id}/print`} />
            <Row title="Spreadsheet of scores" href={`${AREA}/api/events/${event.id}/export?format=csv`} />
            {sponsors?.length > 0 && plan?.features?.sponsors && <Row title="Report for your sponsors" note="How often the pages with their logos were opened" to={`${AREA}/event/${event.id}/sponsor-report`} />}
            <Row title="Fix a score" note="The public results change right away" to={tab('teams')} />
            <Row title="Open scoring again" onClick={reopen} />
          </List>
        </div>
        <div>
          <SideGames gameResults={gameResults} tally={tally} event={event} />
          {plan?.features?.rematch && <RematchCard event={event} />}
        </div>
      </div>
    </>
  );
}

// The main table everyone else sees, first places only. It comes with the
// page's own data: the public leaderboard keeps its answer for a few seconds,
// and a match can be won by the finish itself.
function Leaders({ event, board, title, win, gameResults: results }) {
  const hidden = !(event.leaderboard_visible === 1 || event.leaderboard_visible === true);
  const rankBy = board?.rank_by;
  const points = byPoints(rankBy);
  const all = standings(board?.teams || [], { holes: event.holes, rankBy }).filter((r) => r.place != null || r.team.holes_completed > 0);
  const placed = all.filter((r) => r.place != null);
  const rows = (placed.length ? placed : all).slice(0, win ? 5 : 6); // nobody has a place: the scores still show
  const first = placed.filter((r) => r.place === 1).map((r) => r.team.team_name);
  const sides = sideLines(results, rankBy);
  const score = (t) => (points ? boardText(rankBy, t) : parText(rankBy === 'net' ? t.net_to_par : t.to_par));
  return (
    <>
      {win && !sides.length ? <h2>{first.length === 1 ? `${first[0]} wins` : first.length > 1 ? `${listNames(first)} tie for first` : 'Finished'}</h2> : !win && <h3>{title}</h3>}
      {!hidden && <SideResult results={results} game={rankBy} />}
      {hidden ? <p className="ev-soft">The leaderboard is hidden, so the order isn't shown here either.</p>
        : rows.length ? <List>{rows.map((r) => <Row key={r.team.id || r.team.team_id || r.team.team_name} title={r.place == null ? r.team.team_name : `${r.label}. ${r.team.team_name}`} end={<b className={points ? undefined : `ev-par ${score(r.team)[0] === '-' ? 'under' : ''}`}>{score(r.team)}</b>} />)}</List>
          : !noPlaceNote(board?.teams) && <p className="ev-soft">No scores yet.</p>}
      {!hidden && noPlaceNote(board?.teams) && <p className="ev-soft">{noPlaceNote(board.teams)}</p>}
    </>
  );
}

function SideGames({ gameResults, tally, event }) {
  const [open, setOpen] = useState(false);
  const any = Object.keys(gameResults || {}).some((g) => g !== 'stroke_play' && !/_detail$|_carry$/.test(g));
  if (!any && !tally) return null;
  return (
    <List>
      <Row title="Side games" note="Skins, points and matches so far" open={open} onClick={() => setOpen(!open)}>
        <GameStandings gameResults={gameResults} />
        {tally && <div className="pt-card"><h3>{tally.title} (set by the group's scorer)</h3><TallyView tally={tally} eventName={event.name || ''} /></div>}
      </Row>
    </List>
  );
}
