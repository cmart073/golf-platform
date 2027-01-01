// FL-100: set once, then left alone. Each line shows what it's set to now;
// tap it to change it.
import React, { useState } from 'react';
import { AREA } from '../area.js';
import { api } from '../api';
import { TeeTimeEditor } from '../components/DayOfCard.jsx';
import { EventRules } from '../components/GameGuide.jsx';
import RoundsCard from '../components/RoundsCard.jsx';
import GameSettingsCard from '../components/event/GameSettingsCard.jsx';
import HoleSetupCard from '../components/event/HoleSetupCard.jsx';
import JeffMartinAdminPanel from '../components/event/JeffMartinAdminPanel.jsx';
import SponsorSection from '../components/event/SponsorSection.jsx';
import SponsorExposureCard from '../components/event/SponsorExposureCard.jsx';
import SidesPick from '../components/SidesPick.jsx';
import { sidesDenyBody } from '../../functions/_plan_limits.js';
import { canHaveSides, sidesText } from '../lib/sides.js';
import { isSwitching, partnersConfig, readPartners, sameSides, sidesStay } from '../../functions/_partners.js';
import { notSent } from '../components/event/useEvent.js';
import { gameLabel } from '../components/event/format.jsx';
import { formatEventDate } from '../lib/leaderboard.js';
import { formatTeeTime } from '../../functions/_setup_checks.js';
import { List, Row } from './ui.jsx';
import { count, isShotgun, listNames } from './helpers.js';

export default function Settings(p) {
  const { event, org, plan, holes, teams, sponsors, totalPar, params, setParam, settings, savedGames, gameResults, tally, load, sure, showToast, ask, lbVisible, setBoard, go } = p;
  const live = event.status === 'live';
  const open = params.get('open');
  const flip = (k) => () => setParam('open', open === k ? null : k);
  const row = (k) => ({ open: open === k, onClick: flip(k), id: `set-${k}` });
  const scoresIn = teams.reduce((n, t) => n + Object.keys(t.scores || {}).length, 0);
  const patch = async (body, said) => {
    try { await sure(() => api.patchEvent(event.id, body), (d) => Object.entries(body).every(([k, v]) => String(d.event[k] ?? '') === String(v ?? ''))); showToast(said); setParam('open', null); await load(); } catch (e) { showToast(notSent(e)); }
  };

  // During play these move scores that are already in, so ask first.
  const askPar = live ? async (hole, { par }) => {
    const n = teams.filter((t) => t.scores?.[hole]).length;
    if (!n || par === undefined) return true;
    return ask({ title: `Make hole ${hole} a par ${par}?`, yes: `Make it par ${par}`, body: <p>{count(n, 'team has', 'teams have')} a score there. Their score to par moves for everyone right away.</p> });
  } : undefined;
  const saveGames = async () => {
    if (live && scoresIn && !(await ask({ title: 'Change the games during play?', yes: 'Save the change', body: <p>{count(scoresIn, 'hole score')} {scoresIn === 1 ? 'is' : 'are'} in. The standings are worked out again for everyone right away.</p> }))) return;
    await settings.saveGameSettings();
  };
  const remove = async () => {
    const ok = await ask({ title: `Delete ${event.name}?`, yes: 'Delete it for good', doing: 'Deleting...', danger: true, body: <p>{count(teams.length, 'team')} and {count(scoresIn, 'hole score')} go with it. This can't be undone.</p> });
    if (!ok) return;
    try { await api.deleteEvent(event.id); go(`${AREA}/org/${event.org_id}`); } catch (e) { showToast(notSent(e)); }
    ask(null);
  };

  // FAIR-79: who plays with whom, for three or four single golfers.
  const now = readPartners(event, teams);
  const single = teams.every((t) => (t.players || []).length <= 1) && Number(event.team_size || 1) === 1;
  const sidesRow = (now || (single && canHaveSides(savedGames, teams.length) && !(plan && sidesDenyBody(plan, savedGames)))) && (
    <Row title="Who plays together" note={now ? (now.turns ? 'Partners switch. First: ' : '') + sidesText(now.sides.map((s) => s.map((id) => now.golfers.find((g) => g.id === id).team_name))) : 'Everyone for themselves'} {...row('sides')}>
      <EventSides key={JSON.stringify(now?.turns || now?.sides || null)} maySwitch={!plan || !sidesDenyBody(plan, savedGames, true)} holes={holes.length || event.holes} event={event} teams={teams} games={savedGames} now={now} scoresIn={scoresIn} ask={ask} load={load} showToast={showToast} sure={sure} />
    </Row>
  );
  const games = [...new Set(savedGames.map((g) => (['bingo', 'bango', 'bongo'].includes(g) ? 'Bingo Bango Bongo' : gameLabel(g).replace(/^[^A-Za-z0-9]+/, ''))))];
  const start = [isShotgun(event) ? 'Shotgun' : null, event.start_time ? formatTeeTime(event.start_time) : null].filter(Boolean).join(', ');
  const logos = sponsors || [];

  return (
    <>
      <h2>Settings</h2>
      {live && <div className="ev-warn"><b>Play is on</b><p>Changes to pars or games move scores that are already in. We ask first.</p></div>}
      <div className="ev-two">
        <div>
          <h3>The day</h3>
          <List>
            <Row title="Name and date" note={[event.name, formatEventDate(event.date)].filter(Boolean).join(', ')} {...row('name')}>
              <NameDate event={event} onSave={(b) => patch(b, 'Saved')} />
            </Row>
            <Row title="Course and pars" note={`Par ${totalPar}, ${holes.length} holes`} {...row('holes')}>
              <HoleSetupCard eventId={event.id} event={event} holes={holes} totalPar={totalPar} onUpdate={load} showToast={showToast} askFirst={askPar} />
            </Row>
            <Row title="Start" note={start || 'No time set'} {...row('start')}>
              {event.status === 'completed' ? <p className="ev-soft">The event is finished.</p>
                : <TeeTimeEditor value={event.start_time || ''} onSave={async (t) => { await api.patchEvent(event.id, { start_time: t }); await load(); }} />}
            </Row>
            <Row title="More days" note="Add a round, or see the other days" {...row('days')}><RoundsCard key={event.id} eventId={event.id} onToast={showToast} /></Row>
          </List>
          <h3>The game</h3>
          <List>
            <Row title="Games and scoring" note={games.join(', ')} {...row('games')}>
              <GameSettingsCard standings={false} eventId={event.id} event={event} teams={teams} gameResults={gameResults} tally={tally} onUpdate={load} showToast={showToast} {...settings} saveGameSettings={saveGames} />
            </Row>
            {sidesRow}
            <Row title="Rules players see" note="On their card and on the leaderboard" {...row('rules')}>
              <EventRules enabledGames={savedGames} presetId={event.format_preset} skinsCarryover={settings.skinsCarryover} sides={!!now} title="Rules for this event" />
            </Row>
            {savedGames.includes('jeff_martin') && <Row title="Jeff Martin scores" {...row('jm')}><JeffMartinAdminPanel eventId={event.id} holes={holes} showToast={showToast} /></Row>}
          </List>
        </div>
        <div>
          <h3>What people see</h3>
          <List>
            <Row title="Sponsors" note={logos.length ? (listNames(logos.map((s) => s.name).filter(Boolean)) || count(logos.length, 'logo')) : 'None yet'} {...row('sponsors')}>
              <SponsorSection eventId={event.id} sponsors={sponsors} onUpdate={load} ask={ask} locked={!!plan && !plan.features?.sponsors} planName={plan?.name}
                holeCount={Number(event.holes) || 18} orgId={event.org_id || null} orgName={org?.name || ''} />
              <SponsorExposureCard eventId={event.id} sponsorCount={logos.length} plan={plan} />
            </Row>
            <Row title="Names" note={event.name_display === 'short' ? 'First name and last initial' : 'Full names'} {...row('names')}>
              <NamesChoice event={event} load={load} sure={sure} showToast={showToast} />
            </Row>
            <Row title="Leaderboard" note={lbVisible ? 'Anyone with the link can see it' : 'Hidden'} end={lbVisible ? 'Hide' : 'Show'} onClick={() => setBoard(!lbVisible)} />
          </List>
          <h3>Records</h3>
          <List><Row title="Who changed what" to={`${AREA}/event/${event.id}/audit`} /></List>
          <button type="button" className="ev-delete" onClick={remove}>Delete this event</button>
        </div>
      </div>
    </>
  );
}

function NameDate({ event, onSave }) {
  const [name, setName] = useState(event.name || ''); const [date, setDate] = useState(event.date || '');
  const same = name.trim() === event.name && date === (event.date || '');
  return (
    <>
      <label className="ev-field">Event name<input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
      <label className="ev-field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <p className="ev-soft">Links and printed signs keep working.</p>
      <button type="button" className="sc-btn ev-small" disabled={same || !name.trim()} onClick={() => onSave({ name: name.trim(), date: date || null })}>Save</button>
    </>
  );
}

// Changing the sides counts the match again from hole 1, so ask once there are
// scores. The server says no to a press that is on, and so does this.
function EventSides({ event, teams, games, now, holes, maySwitch, scoresIn, ask, load, showToast, sure }) {
  const was = !!now?.turns;
  const [sides, setSides] = useState(now?.sides || null); const [turns, setTurns] = useState(was);
  const stay = sidesStay(event, teams, []);
  const save = async () => {
    if (scoresIn && !(await ask({ title: 'Change the sides?', yes: 'Change them', body: <p>This counts the whole round again from hole 1 with the new sides.</p> }))) return;
    try { await sure(() => api.setEventSides(event.id, sides, turns), (d) => sameSides(partnersConfig(d.event)?.sides?.[0] || null, isSwitching(d.event), sides, turns)); showToast('Saved'); await load(); } catch (e) { showToast(notSent(e)); }
    ask(null);
  };
  if (stay) return <p className="ev-soft">{stay}</p>;
  return (
    <>
      <SidesPick golfers={teams.map((t) => ({ id: t.id, name: t.team_name }))} sides={sides} switching={turns} holes={holes} maySwitch={maySwitch} onPick={(s, t) => { setSides(s); setTurns(!!t); }} games={games} />
      <button type="button" className="sc-btn ev-small" disabled={sameSides(now?.sides || null, was, sides, turns) || sides?.length === 0} onClick={save}>Save</button>
    </>
  );
}

function NamesChoice({ event, load, sure, showToast }) {
  const now = event.name_display === 'short' ? 'short' : 'full';
  const pick = async (v) => {
    if (v === now) return;
    try { await sure(() => api.setNameDisplay(event.id, v), (d) => (d.event.name_display === 'short' ? 'short' : 'full') === v); showToast(v === 'short' ? 'Public pages show first name and last initial' : 'Public pages show full names'); await load(); } catch (e) { showToast(notSent(e)); }
  };
  return (
    <>
      <div className="sc-pick" role="group" aria-label="Show player names as">
        {[['full', 'Full names'], ['short', 'First name and last initial']].map(([v, t]) => <button key={v} type="button" className={now === v ? 'on' : undefined} aria-pressed={now === v} onClick={() => pick(v)}>{t}</button>)}
      </div>
      <p className="ev-soft">For the leaderboard, TV, results and your website. It shortens team names too. Free rounds always show first name and last initial.</p>
    </>
  );
}
