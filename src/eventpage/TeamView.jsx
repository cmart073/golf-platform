// FL-100: one team, opened from the list. Tap a hole, tap the score: the same
// buttons players use.
import React, { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import { formatTeeTime } from '../../functions/_setup_checks.js';
import { CardTable } from '../scorecard/parts.jsx';
import ScorePad from '../scorecard/ScorePad.jsx';
import { List, Row, copy } from './ui.jsx';
import StrokesSwitch from '../components/event/StrokesSwitch.jsx';
import { count, parText, progress } from './helpers.js';

const sfPoints = (d) => (d >= 2 ? 0 : d <= -4 ? 6 : 2 - d);

export default function TeamView({ event, team, holes, tab, solo, holesOn, enabledGames, gameResults, origin, showToast, saved, onFail, ask, go, load, sure, notIn }) {
  const [open, setOpen] = useState(null);
  const [hole, setHole] = useState(null);
  const [busy, setBusy] = useState(false);
  const x = progress(team, holes);
  const link = `${origin}/score/${team.access_token}`;
  const over = event.status === 'completed';
  const flip = (k) => () => setOpen(open === k ? null : k);
  // went(team): is the change there? Only asked when the answer got lost.
  const mine = (went) => (d) => { const t = d.teams.find((y) => y.id === team.id); return went(t); };
  const run = async (f, said, went) => {
    setBusy(true);
    try { await sure(f, mine(went)); showToast(said); setOpen(null); await saved(); return true; } catch (e) { onFail(e); return false; } finally { setBusy(false); }
  };

  // Fixes go one at a time, in the order they were tapped: on slow signal the
  // last tap counts. wanted: what was tapped and isn't in yet, by hole.
  const [wanted, setWanted] = useState({});
  const want = useRef({});
  const turn = useRef(Promise.resolve());
  const setWant = (h, v) => { const w = { ...want.current }; if (v == null) delete w[h]; else w[h] = v; want.current = w; setWanted(w); };
  const fix = async (v) => {
    const h = hole;
    const was = want.current[h] ?? team.scores?.[h]?.strokes ?? null;
    if (v === was) return;
    if (over && !(await ask({ title: `Change ${team.team_name}, hole ${h}: ${was ?? 'blank'} to ${v}?`, yes: 'Change it', body: <p>The event is finished. The public results change right away.</p> }))) return;
    setWant(h, v);
    turn.current = turn.current.then(async () => {
      if (want.current[h] !== v) return; // tapped again since
      try {
        await sure(() => api.overrideScore(event.id, team.id, { hole_number: h, strokes: v }), mine((t) => t?.scores?.[h]?.strokes === v));
        if (want.current[h] === v) showToast(`Hole ${h} is now ${v}`);
        await saved();
      } catch (e) { if (want.current[h] === v) onFail(e); }
      if (want.current[h] === v) setWant(h, null);
    });
    await turn.current;
  };
  const remove = async () => {
    // The question says how many scores go, so look first: another phone may
    // have entered some since this page was loaded. And once more after the
    // answer: nothing goes that the question didn't name. The panel is there
    // from the first tap to the end.
    const look = async () => { const d = await load(); return d && (d.teams.find((t) => t.id === team.id) || 'gone'); };
    const inNow = (t) => Object.keys(t.scores || {}).length;
    const inMatch = gameResults?.partners?.sides.some((s) => s.ids.includes(team.id)); // FAIR-79: that match goes on
    const leave = (said) => { ask(null); showToast(said); go(tab('teams')); };
    let now = look();
    for (;;) {
      let n; let gone = false;
      const ok = await ask({ title: `Delete ${team.team_name}?`, yes: `Delete ${team.team_name}`, doing: 'Deleting...', danger: true, body: <p>Looking up how many scores are in.</p> }, now.then((t) => {
        if (t === 'gone') { gone = true; return null; }
        n = inNow(t || team);
        return { body: <p>{n && inMatch ? 'The holes they played and their strokes still count in the match between the sides. ' : ''}{n ? `Their hole scores go with them (${count(n, 'hole')} in), and so do game picks that name them. ` : ''}Their scoring link stops working. This can't be undone.</p> };
      }));
      if (gone) { leave(`${team.team_name} was deleted already`); return; }
      if (!ok) return;
      const t = await look();
      if (!t) { ask(null); showToast(`${notIn()} Nothing was deleted.`); return; }
      if (t === 'gone') { leave(`${team.team_name} was deleted already`); return; }
      if (inNow(t) === n) break;
      now = Promise.resolve(t);
    }
    if (await run(() => api.deleteTeam(event.id, team.id), `${team.team_name} deleted`, (t) => !t)) go(tab('teams'));
    ask(null);
  };
  const newLink = async () => {
    const ok = await ask({ title: 'Make a new scoring link?', yes: 'Make a new link', body: <p>The old link and the printed sign stop working right away.</p> });
    if (ok) run(() => api.regenTeamToken(event.id, team.id), 'New link made', (t) => t && t.access_token !== team.access_token);
  };

  const scores = Object.fromEntries(Object.entries(team.scores || {}).map(([h, s]) => [h, s.strokes ?? s]));
  const fixed = Object.entries(team.scores || {}).filter(([, s]) => s.updated_by === 'admin').map(([h]) => h);
  const skins = (Array.isArray(gameResults?.skins_detail) ? gameResults.skins_detail : []).filter((h) => h.winner_team_id === team.id);
  const extra = [];
  if (enabledGames.includes('jeff_martin')) {
    const values = {};
    for (const h of holes) { const s = scores[h.hole_number]; if (s != null) values[h.hole_number] = sfPoints((team.your_holes?.[h.hole_number] != null ? s - 1 : s) - h.par); }
    extra.push({ name: 'Pts', values, cells: values });
  }

  return (
    <>
      <h2>{team.team_name}</h2>
      <p className="ev-soft">{[team.starting_hole != null && holesOn ? `Starts on hole ${team.starting_hole}` : null, team.tee_time ? `Tee time ${formatTeeTime(team.tee_time)}` : null, team.flight ? `Flight ${team.flight}` : null,
        x.submitted ? 'Card is in' : x.entered ? `${x.entered} of ${holes.length} holes in, ${parText(x.toPar)}` : 'No score yet'].filter(Boolean).join(' · ')}</p>
      {team.locked_at && !over && (
        <div className="ev-warn"><b>They sent in their card</b><p>Open it if they need to change something. You can fix a score below without opening it.</p>
          <button type="button" className="sc-btn out ev-small" disabled={busy} onClick={() => run(() => api.unlockTeam(event.id, team.id), `${team.team_name} can score again`, (t) => t && !t.locked_at)}>Open their card again</button></div>
      )}
      <List>
        <Row title={solo ? 'Name' : 'Team name'} note={team.team_name} open={open === 'name'} onClick={flip('name')}>
          <OneField label={solo ? 'Name' : 'Team name'} value={team.team_name} busy={busy} must onSave={(v) => run(() => api.updateTeam(event.id, team.id, { team_name: v }), 'Name changed', (t) => t?.team_name === v)} />
        </Row>
        <Row title="Players" note={(team.players || []).join(', ') || 'None yet'} open={open === 'players'} onClick={flip('players')}>
          <OneField label="Players, with commas between" value={(team.players || []).join(', ')} busy={busy} onSave={(v) => run(() => api.updateTeam(event.id, team.id, { players: v.split(',').map((n) => n.trim()).filter(Boolean) }), 'Players changed', (t) => (t?.players || []).join() === v.split(',').map((n) => n.trim()).filter(Boolean).join())} />
        </Row>
        {holesOn && (
          <Row title="Starting hole" note={team.starting_hole != null ? `Hole ${team.starting_hole}` : 'Not set'} open={open === 'hole'} onClick={flip('hole')}>
            <div className="sc-pick">
              {Array.from({ length: event.holes }, (_, i) => i + 1).map((n) => <button key={n} type="button" disabled={busy} className={team.starting_hole === n ? 'on' : undefined} aria-pressed={team.starting_hole === n} aria-label={`Start on hole ${n}`} onClick={() => run(() => api.updateStartingHole(event.id, team.id, n), `Starts on hole ${n}`, (t) => t?.starting_hole === n)}>{n}</button>)}
              {team.starting_hole != null && <button type="button" disabled={busy} onClick={() => run(() => api.updateStartingHole(event.id, team.id, null), 'Starting hole cleared', (t) => t && t.starting_hole == null)}>None</button>}
            </div>
          </Row>
        )}
        <Row title={solo ? 'Handicap strokes' : 'Team handicap'} note={team.handicap_strokes ? `${count(team.handicap_strokes, 'stroke')}${Number(event.use_handicaps) === 1 ? '' : ', not counted yet'}` : 'None'} open={open === 'hcp'} onClick={flip('hcp')}>
          <OneField label="Strokes" number value={String(team.handicap_strokes ?? 0)} busy={busy} onSave={(v) => run(() => api.updateHandicap(event.id, team.id, parseInt(v) || 0), 'Handicap changed', (t) => t?.handicap_strokes === (parseInt(v) || 0))} />
          <StrokesSwitch event={event} button="sc-btn out ev-small" onSaved={saved} onFail={onFail} />
        </Row>
        <Row title={solo ? 'Their own card' : 'Their scoring link'} note="Copy it, show it, or make a new one" open={open === 'link'} onClick={flip('link')}>
          <div className="ev-sign"><QRCodeSVG value={link} size={180} level="M" includeMargin /></div>
          <div className="ev-btns">
            <button type="button" className="sc-btn ev-small" onClick={() => copy(link, showToast, 'Link copied')}>Copy the link</button>
            <a className="sc-btn out ev-small" href={link} target="_blank" rel="noopener noreferrer">Open their card</a>
            <button type="button" className="sc-btn out ev-small" disabled={busy} onClick={newLink}>Make a new link</button>
          </div>
        </Row>
      </List>

      <h3>Fix a score</h3>
      <p className="ev-soft">{hole ? `Hole ${hole}, par ${holes.find((h) => h.hole_number === hole)?.par}` : 'Tap a hole on their card.'}</p>
      {hole && <ScorePad key={hole} name={team.team_name} hole={hole} par={holes.find((h) => h.hole_number === hole)?.par} value={wanted[hole] ?? scores[hole] ?? null} waiting={wanted[hole] != null} clearable={false} onPick={fix} />}
      <CardTable holes={holes} rows={[{ id: team.id, name: 'Score', scores, total: null }]} extra={extra} hole={hole} onPick={setHole} />
      {skins.length > 0 && <p className="ev-soft">Skins won on {skins.length === 1 ? 'hole' : 'holes'} {skins.map((h) => (h.carry_pot > 1 ? `${h.hole_number} (${h.carry_pot})` : h.hole_number)).join(', ')}.</p>}
      {fixed.length > 0 && <p className="ev-soft">You changed {fixed.length === 1 ? 'hole' : 'holes'} {fixed.join(', ')}.</p>}
      <button type="button" className="ev-delete" disabled={busy} onClick={remove}>Delete this {solo ? 'player' : 'team'}</button>
    </>
  );
}

function OneField({ label, value, onSave, busy, must, number }) {
  const [v, setV] = useState(value);
  const ok = !busy && v.trim() !== value.trim() && (!must || v.trim());
  return (
    <>
      <label className="ev-field">{label}<input value={v} inputMode={number ? 'numeric' : undefined} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok && onSave(v.trim())} /></label>
      <button type="button" className="sc-btn ev-small" disabled={!ok} onClick={() => onSave(v.trim())}>Save</button>
    </>
  );
}
