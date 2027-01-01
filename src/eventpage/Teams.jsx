// FL-100: the teams tab. A list to scan; everything about a team is inside it.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import PlanLimitNote from '../components/PlanLimitNote.jsx';
import RosterLinks from '../components/RosterLinks.jsx';
import PlayGroupsCard from '../components/event/PlayGroupsCard.jsx';
import { notSent } from '../components/event/useEvent.js';
import TeamView from './TeamView.jsx';
import { List, Row, Sheet } from './ui.jsx';
import { count, isShotgun, needs, openHoles, parText, progress, readList } from './helpers.js';

export default function Teams(p) {
  const { event, teams, holes, plan, tab, params, single, solo, holesOn, load, showToast, ask, sure } = p;
  const [limitError, setLimitError] = useState(null); // FL-60/61
  const [find, setFind] = useState('');
  const [adding, setAdding] = useState(false);
  const [left, setLeft] = useState(false); // lines of a pasted list still to fix
  const [busy, setBusy] = useState(false);
  const onFail = (e) => { if (e?.planLimit) setLimitError(e); else showToast(notSent(e)); };
  const saved = async () => { setLimitError(null); await load(); };
  const limit = limitError && (
    <div className="plan-limit-wrap">
      <PlanLimitNote error={limitError} orgId={event.org_id || null} orgName={p.org?.name || ''} className="plan-limit-note" />
      <button type="button" className="plan-limit-close" aria-label="Close" onClick={() => setLimitError(null)}>✕</button>
    </div>
  );
  const who = solo ? 'player' : 'team';

  const one = teams.find((t) => t.id === params.get('team'));
  if (one) return <>{limit}<TeamView key={one.id} {...p} team={one} onFail={onFail} saved={saved} /></>;

  const lack = (t) => needs(event, t).filter((n) => (n === 'hole' ? holesOn : plan?.id !== 'group_free' && !solo));
  const text = find.trim().toLowerCase();
  const match = (t) => !text || t.team_name.toLowerCase().includes(text) || (t.players || []).some((x) => String(x).toLowerCase().includes(text));
  const shown = teams.filter(match);
  const todo = shown.filter((t) => lack(t).length);
  const rest = shown.filter((t) => !lack(t).length);
  const noHole = teams.filter((t) => lack(t).includes('hole'));

  const about = (t) => {
    const x = progress(t, holes);
    const l = lack(t);
    const names = (t.players || []).length;
    const bits = [];
    if (l.includes('hole')) bits.push('No starting hole');
    else if (t.starting_hole != null && holesOn) bits.push(`Hole ${t.starting_hole}`);
    if (l.includes('names')) bits.push(names ? `${names} of ${event.team_size || '?'} names` : 'No names');
    else if (!solo && names && !x.entered) bits.push(t.players.join(', '));
    if (t.flight) bits.push(`Flight ${t.flight}`);
    if (x.submitted) bits.push('Card is in');
    else if (x.entered) bits.push(`${x.entered} of ${holes.length} holes in`);
    return bits.join(' · ');
  };
  const line = (t) => <Row key={t.id} title={t.team_name} note={about(t) || undefined} mark={lack(t).length ? 'w' : undefined}
    end={progress(t, holes).entered ? <>{parText(progress(t, holes).toPar)}<span className="ev-go" aria-hidden="true">›</span></> : undefined} to={tab('teams', { team: t.id })} />;

  const giveHoles = async () => {
    const plan_ = openHoles(teams, event.holes);
    const ok = await ask({
      title: `Give ${count(plan_.length, 'team')} a starting hole?`, yes: plan_.length === 1 ? 'Set it' : 'Set them',
      body: <><p>Free holes first. Teams that have a hole keep it.</p><List>{plan_.map(({ team, hole }) => <Row key={team.id} title={team.team_name} end={`Hole ${hole}`} />)}</List></>,
    });
    if (!ok) return;
    setBusy(true);
    let n = 0;
    try { for (const { team, hole } of plan_) { await sure(() => api.updateStartingHole(event.id, team.id, hole), (d) => d.teams.find((t) => t.id === team.id)?.starting_hole === hole); n += 1; } showToast(`${count(n, 'starting hole')} set`); }
    catch (e) { onFail(e); }
    finally { setBusy(false); await load(); }
  };

  return (
    <>
      <div className="ev-head"><h2>{teams.length ? count(teams.length, who) : `No ${who}s yet`}</h2>
        {teams.length > 0 && <button type="button" className="sc-btn out ev-small" onClick={() => setAdding(true)}>Add {solo ? 'players' : 'teams'}</button>}</div>
      {limit}
      {(teams.length === 0 || left) && <AddTeams {...p} onFail={onFail} saved={saved} onLeft={setLeft} />}
      {teams.length > 0 && (
          <>
            {teams.length > 6 && <label className="ev-field"><span className="sr-only">Find</span><input value={find} onChange={(e) => setFind(e.target.value)} placeholder={solo ? 'Find a player' : 'Find a team or a player'} /></label>}
            {todo.length > 0 && <><h3>Need something ({todo.length})</h3><List>{todo.map(line)}</List></>}
            {noHole.length > 0 && <button type="button" className="sc-btn out ev-small" disabled={busy} onClick={giveHoles}>{busy ? 'Setting them…' : 'Give them open holes'}</button>}
            {rest.length > 0 && <>{todo.length > 0 && <h3>All set ({rest.length})</h3>}<List>{rest.map(line)}</List></>}
            {!shown.length && <p className="ev-soft">Nobody by that name.</p>}
          </>
        )}
      {plan?.id !== 'group_free' && !solo && <RosterLinks eventId={event.id} event={event} teams={teams} onUpdate={load} showToast={showToast} onFail={onFail} />}
      {single && teams.length > 0 && <PlayGroupsCard eventId={event.id} event={event} teams={teams} showToast={showToast} />}
      {adding && <Sheet label={`Add ${who}s`} onClose={() => setAdding(false)}>
        <div className="sc-sheet-title">Add {who}s</div>{limit}
        <AddTeams {...p} onFail={onFail} saved={async () => { await saved(); }} done={() => setAdding(false)} />
      </Sheet>}
    </>
  );
}

function AddTeams({ event, teams, solo, holesOn, load, sure, saved, onFail, onLeft, showToast, done }) {
  const [way, setWay] = useState(teams.length ? 'one' : null);
  const [name, setName] = useState(''); const [players, setPlayers] = useState(''); const [hcp, setHcp] = useState('');
  const [list, setList] = useState(''); const [bad, setBad] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setBad([]); }, [list]);
  const who = solo ? 'player' : 'team';
  // Adding twice makes a team twice. So when an answer got lost, look whether
  // they went in, and look again before the next try: the first one can get
  // there a moment after that look.
  const unsure = useRef(null);
  const add = async (names, f) => {
    const key = names.join('\n');
    const had = unsure.current?.key === key ? unsure.current.had : new Set(teams.map((t) => t.id));
    const went = (d) => { const fresh = d.teams.filter((t) => !had.has(t.id)).map((t) => t.team_name); return names.every((n) => fresh.includes(n)); };
    if (unsure.current?.key === key) {
      const d = await load();
      if (!d) throw Object.assign(new Error('no answer'), { unsure: true });
      if (went(d)) { unsure.current = null; return; }
    }
    unsure.current = { key, had };
    try { await sure(f, went); unsure.current = null; } catch (e) { if (e.fromServer) unsure.current = null; throw e; }
  };
  const run = async (f) => { setBusy(true); try { await f(); } catch (e) { onFail(e); } finally { setBusy(false); } };

  const addOne = () => run(async () => {
    const names = players.split(',').map((x) => x.trim()).filter(Boolean);
    await add([name.trim()], () => api.addTeam(event.id, { team_name: name.trim(), players: names.length ? names : undefined, handicap_strokes: parseInt(hcp) || 0 }));
    showToast(`${name.trim()} added`); setName(''); setPlayers(''); setHcp(''); await saved();
  });
  const addList = (goodOnly) => run(async () => {
    const r = readList(list);
    if (r.bad.length && !goodOnly) { setBad(r.bad); return; }
    if (!r.good.length) return;
    await add(r.good.map((l) => l.split(',')[0].trim()), () => api.bulkImport(event.id, r.good.join('\n')));
    onLeft?.(r.bad.length > 0); // this box stays while a line is left to fix
    showToast(`${count(r.good.length, who)} added`); await saved();
    if (r.bad.length) { setList(r.bad.map((b) => b.text).join('\n')); setBad([]); } else { setList(''); done?.(); }
  });
  const good = bad.length ? readList(list).good.length : 0;

  return (
    <>
      {!teams.length && <p className="ev-soft">Two ways to add them.</p>}
      <List>
        <Row title="Paste a list" note="From a spreadsheet or an email" open={way === 'list'} onClick={() => setWay(way === 'list' ? null : 'list')}>
          <label className={`ev-field${bad.length ? ' bad' : ''}`}>One {who} a line
            <textarea rows={6} value={list} onChange={(e) => setList(e.target.value)} aria-invalid={bad.length > 0}
              placeholder={solo ? 'Mike\nDave' : holesOn ? 'Magnolia, Mike, Dave, Tom, Joe, 3\nCypress, Cal, Dee, Ray, Lou, 4' : 'Magnolia, Mike, Dave\nCypress, Cal, Dee'} />
          </label>
          {bad.map((b) => <p key={b.line} className="ev-err" role="alert">{b.why} <code>{b.text}</code></p>)}
          <p className="ev-soft">{solo ? 'Just the names.' : <>Team name first, then the players, with commas between.{holesOn && ' A number at the end is the starting hole.'}</>}</p>
          <button type="button" className="sc-btn ev-small" disabled={busy || !list.trim()} onClick={() => addList(false)}>{busy ? 'Adding…' : 'Add the list'}</button>
          {good > 0 && <button type="button" className="sc-btn out ev-small" disabled={busy} onClick={() => addList(true)}>Add the {count(good, `good ${who}`)}</button>}
        </Row>
        <Row title="Type one in" note={solo ? undefined : 'Just the team name is fine. Each captain can fill in the players from a link'} open={way === 'one'} onClick={() => setWay(way === 'one' ? null : 'one')}>
          <label className="ev-field">{solo ? 'Player' : 'Team name'}<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && !busy && addOne()} /></label>
          {!solo && <label className="ev-field">Players, with commas between (optional)<input value={players} onChange={(e) => setPlayers(e.target.value)} /></label>}
          <label className="ev-field">Handicap strokes (optional)<input inputMode="numeric" value={hcp} onChange={(e) => setHcp(e.target.value)} /></label>
          <button type="button" className="sc-btn ev-small" disabled={busy || !name.trim()} onClick={addOne}>{busy ? 'Adding…' : `Add this ${who}`}</button>
        </Row>
      </List>
      {done && <div className="sc-sheet-actions"><button type="button" className="sc-btn out" onClick={done}>Done</button></div>}
    </>
  );
}
