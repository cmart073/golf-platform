import { OWNER_AREA, publicOrigin } from '../area.js';
import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../api';
import { CONTACT_EMAIL } from '../lib/contact.js';
import { pressDone, pressKey } from '../lib/pressKey.js';
import { setPlan } from '../lib/setPlan.js';
import '../styles/season.css';

// Commissioner's season settings for one organization: switch season
// standings on, pick the group plan, set up seasons and their points rule,
// choose which rounds count, and merge player names.

const MODE_LABELS = {
  beat_field: 'Beat the field (1 point per player or team you finish ahead of)',
  place_table: 'Points by place (for example 5, 3, 2, 1)',
};

function planLine(p) {
  if (p.event_limit) return `${p.name}: one event, $${p.price}`;
  if (p.season_end) return `${p.name}: April 1 to October 31, $${p.price.toLocaleString('en-US')}`;
  if (!p.group) return `${p.name}: outings, courses and paid setups, no limits`;
  const who = p.players == null ? '17+ players' : `up to ${p.players} players`;
  const price = p.price ? `$${p.price} a season` : 'free';
  return `${p.name}: ${who}, ${price}`;
}

function aliasesToText(raw) {
  try {
    const obj = JSON.parse(raw || '{}');
    return Object.entries(obj).map(([from, to]) => `${from} = ${to}`).join('\n');
  } catch { return ''; }
}

function SeasonEditor({ initial, onSave, onCancel, onDelete, saving, allow = {} }) {
  const [f, setF] = useState(() => ({
    name: initial?.name || '',
    starts_on: initial?.starts_on || '',
    ends_on: initial?.ends_on || '',
    points_mode: initial?.points_mode || 'beat_field',
    points_table: (() => {
      try { return JSON.parse(initial?.points_table_json || '[5,3,2,1]').join(', '); } catch { return '5, 3, 2, 1'; }
    })(),
    show_up_points: initial?.show_up_points ?? 0,
    best_rounds: initial?.best_rounds ?? 0,
    is_public: initial ? Number(initial.is_public) !== 0 : true,
    picked_only: Number(initial?.picked_only) === 1,
  }));
  const leagueLocked = !allow.leagues && Number(initial?.picked_only) !== 1;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <div className="season-editor">
      <div className="form-row">
        <div className="form-group">
          <label>Season name</label>
          <input value={f.name} onChange={set('name')} placeholder="2027 Season" />
        </div>
        <div className="form-group">
          <label>Points rule</label>
          <select value={f.points_mode} onChange={set('points_mode')}>
            {Object.entries(MODE_LABELS).map(([id, label]) => {
              const locked = id === 'place_table' && !allow.custom_points && initial?.points_mode !== 'place_table';
              return <option key={id} value={id} disabled={locked}>{label}{locked ? ' (League plan)' : ''}</option>;
            })}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label>Starts</label>
          <input type="date" value={f.starts_on} onChange={set('starts_on')} />
        </div>
        <div className="form-group">
          <label>Ends</label>
          <input type="date" value={f.ends_on} onChange={set('ends_on')} />
        </div>
      </div>
      {f.points_mode === 'place_table' && (
        <div className="form-group">
          <label>Points for 1st, 2nd, 3rd and so on</label>
          <input value={f.points_table} onChange={set('points_table')} placeholder="5, 3, 2, 1" />
          <div className="season-hint">Places past the list score 0. Last place always scores 0. Ties share the points.</div>
        </div>
      )}
      <div className="form-row">
        <div className="form-group">
          <label>Points for showing up</label>
          <input type="number" min="0" max="100" step="0.5" value={f.show_up_points} onChange={set('show_up_points')} />
        </div>
        <div className="form-group">
          <label>Only count best rounds (0 = all){!allow.best_rounds && ' · Crew plan and up'}</label>
          <input type="number" min="0" max="200" value={f.best_rounds} onChange={set('best_rounds')}
            disabled={!allow.best_rounds && !Number(initial?.best_rounds)} />
        </div>
      </div>
      <label className="season-check">
        <input type="checkbox" checked={f.is_public} onChange={set('is_public')} /> Show this season on the public standings page
      </label>
      <label className="season-check">
        <input type="checkbox" checked={f.picked_only} onChange={set('picked_only')} disabled={leagueLocked} />
        {' '}Only rounds picked for this league
        {leagueLocked && ' · League plan'}
      </label>
      <div className="season-hint">
        Turn this on for a league (a Tuesday men's league, say). It then counts only the rounds you put in it, and its rounds stay out of your other seasons. Outings stay out unless you pick them.
      </div>
      <div className="season-editor-actions">
        <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => onSave({
          ...f,
          show_up_points: Number(f.show_up_points) || 0,
          best_rounds: Number(f.best_rounds) || 0,
        })}>{saving ? 'Saving...' : 'Save season'}</button>
        <button className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
        {onDelete && <button className="btn btn-danger btn-sm" onClick={onDelete}>Delete season</button>}
      </div>
    </div>
  );
}

export default function SeasonSettings({ orgId }) {
  const [data, setData] = useState(null);
  const [seasonId, setSeasonId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null); // 'new' | season id | null
  const [aliasText, setAliasText] = useState('');

  const load = useCallback(async (sid = seasonId) => {
    try {
      const d = await api.getSeason(orgId, sid || undefined);
      setData(d);
      setAliasText(aliasesToText(d.aliases_raw));
      if (!sid && d.season) setSeasonId(d.season.id);
      setError('');
    } catch (e) { setError(e.message); }
  }, [orgId, seasonId]);

  useEffect(() => { load(); }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, okMsg) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); if (okMsg) setNotice(okMsg); await load(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  // FL-106: one open form makes one season. After a lost answer the next press
  // gets the one the first press made, with whatever was changed since.
  const addSeason = async (body) => {
    const { key, changed } = pressKey('season', JSON.stringify(body), { stick: true });
    let made;
    try {
      made = await api.createSeason(orgId, { ...body, once: key });
      if (made.existing && changed) await api.patchSeasonById(orgId, made.id, body);
    } catch (e) {
      if (e.status) throw e;
      throw new Error('We can\u2019t tell if that went in: no signal. Press Save again when it\u2019s back. It won\u2019t be made twice.');
    }
    pressDone('season');
    return made.id;
  };

  if (!data) {
    return (
      <div className="card">
        <h2 style={{ margin: 0 }}>🏆 Season standings</h2>
        {error ? <p className="season-error">{error}</p> : <p className="muted">Loading...</p>}
      </div>
    );
  }

  const { season_tracking: on, plan, plans, seasons, season, rounds, standings, org } = data;
  const publicUrl = `/o/${org.slug}/season`;
  const players = standings.length;
  const overLimit = plan.players != null && players > plan.players;
  const editingSeason = editing && editing !== 'new' ? seasons.find(s => s.id === editing) : null;
  const leagues = seasons.filter(s => Number(s.picked_only) === 1);
  const canLeague = OWNER_AREA || !!plan.features?.leagues;
  const leagueLink = (id) => `${publicOrigin()}${publicUrl}?season=${encodeURIComponent(id)}`;
  const copyLink = async (id) => {
    try { await navigator.clipboard.writeText(leagueLink(id)); setNotice('Link copied.'); }
    catch { window.prompt('Copy this link', leagueLink(id)); }
  };

  return (
    <div className="card season-card">
      <div className="season-card-head">
        <div>
          <h2 style={{ margin: 0 }}>🏆 Season standings</h2>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Every finished round earns points by finish, whatever game was played.
          </p>
        </div>
        <label className="season-switch">
          <input type="checkbox" checked={on} disabled={busy}
            onChange={(e) => run(() => api.patchSeason(orgId, { season_tracking: e.target.checked }),
              e.target.checked ? 'Season standings are on.' : 'Season standings are off.')} />
          <span>{on ? 'On' : 'Off'}</span>
        </label>
      </div>

      {error && <p className="season-error">{error}</p>}
      {notice && <p className="season-notice">{notice}</p>}

      <div className="form-group season-plan">
        <label>{OWNER_AREA ? 'What they paid for' : 'Your plan'}</label>
        {OWNER_AREA ? (
          <select value={plan.id} disabled={busy}
            onChange={(e) => { const to = e.target.value; run(async () => { if (await setPlan(orgId, to)) setNotice('Plan saved.'); }); }}>
            {plans.map(p => <option key={p.id} value={p.id}>{planLine(p)}</option>)}
          </select>
        ) : (
          <div className="season-plan-fixed">{planLine(plan)}</div>
        )}
        <div className="season-hint">
          {players} player{players === 1 ? '' : 's'} this season.
          {overLimit && ` That is over the ${plan.name} limit of ${plan.players}; the public page shows an upgrade note.`}
          {plan.group && !plan.extras && ' On Group Free, rivalries, partner records, double points and past seasons show as locked previews.'}
          {!OWNER_AREA && plan.group && ` To change plans, email ${CONTACT_EMAIL}.`}
        </div>
      </div>

      {!on ? (
        <p className="muted">Turn standings on to start a season. Rounds you already finished count right away.</p>
      ) : (
        <>
          <div className="season-row">
            <div className="form-group" style={{ flex: 1, marginBottom: 0 }}>
              <label>Season</label>
              <select value={seasonId} onChange={(e) => { setSeasonId(e.target.value); setEditing(null); load(e.target.value); }}>
                {seasons.map(s => <option key={s.id} value={s.id}>{Number(s.picked_only) === 1 ? 'League: ' : ''}{s.name}{Number(s.is_public) === 0 ? ' (hidden)' : ''}</option>)}
                <option value="all">All time</option>
              </select>
            </div>
            {season && <button className="btn btn-secondary btn-sm" onClick={() => setEditing(season.id)}>Edit season</button>}
            <button className="btn btn-secondary btn-sm" onClick={() => { pressDone('season'); setEditing('new'); }}>+ New season</button>
            <a className="btn btn-primary btn-sm" href={publicOrigin() + publicUrl} target="_blank" rel="noreferrer">Open public page</a>
          </div>

          {season?.rule && !editing && <p className="season-rule">{season.rule}</p>}

          {leagues.length > 0 && !editing && (
            <div className="season-leagues">
              <h3 className="season-sub">Leagues</h3>
              {leagues.map(l => (
                <div key={l.id} className="season-league-row">
                  <strong>{l.name}</strong>
                  {Number(l.is_public) === 0
                    ? <span className="season-hint"> · hidden from the public page</span>
                    : <>
                        <code className="season-league-link">{`${publicUrl}?season=${l.id}`}</code>
                        <button className="btn btn-secondary btn-sm" onClick={() => copyLink(l.id)}>Copy</button>
                      </>}
                </div>
              ))}
            </div>
          )}

          {editing && (
            <SeasonEditor
              key={editing}
              initial={editingSeason}
              saving={busy}
              allow={OWNER_AREA ? { custom_points: true, best_rounds: true, leagues: true } : (plan.features || {})}
              onCancel={() => { pressDone('season'); setEditing(null); }}
              onSave={(body) => run(async () => {
                if (editing === 'new') {
                  setSeasonId(await addSeason(body));
                } else {
                  await api.patchSeasonById(orgId, editing, body);
                }
                setEditing(null);
              }, 'Season saved.')}
              onDelete={editingSeason && seasons.length > 1 ? () => {
                if (!window.confirm(`Delete "${editingSeason.name}"? Rounds and scores stay; only this season's settings go.`)) return;
                run(async () => { await api.deleteSeason(orgId, editingSeason.id); setSeasonId(''); setEditing(null); }, 'Season deleted.');
              } : null}
            />
          )}

          <h3 className="season-sub">Standings preview</h3>
          {standings.length === 0 ? (
            <div className="empty-state">No finished rounds in this season yet.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>Player</th><th>Pts</th><th>Rounds</th><th>Wins</th><th>Beat %</th></tr></thead>
                <tbody>
                  {standings.slice(0, 10).map(p => (
                    <tr key={p.key}>
                      <td>{p.pos}</td><td>{p.name}</td><td><strong>{p.points}</strong></td>
                      <td>{p.rounds}</td><td>{p.wins}</td><td>{p.beat_pct == null ? '–' : `${p.beat_pct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="season-sub">Finished rounds</h3>
          {rounds.length === 0 ? (
            <div className="empty-state">Finish a round and it shows up here.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Round</th><th>Date</th><th>Counts</th><th>Points</th><th>Who wins it</th>{leagues.length > 0 && <th>League</th>}</tr></thead>
                <tbody>
                  {rounds.map(r => (
                    <tr key={r.event_id} className={r.in_season ? '' : 'season-out'}>
                      <td>{r.name}<div className="season-hint">{r.teams} {r.teams === 1 ? 'entry' : 'entries'}{r.in_season ? '' : ' · outside this season'}</div></td>
                      <td>{r.date || '–'}</td>
                      <td>
                        <input type="checkbox" checked={r.counts} disabled={busy}
                          onChange={(e) => run(() => api.patchSeasonRound(orgId, { event_id: r.event_id, counts: e.target.checked }))} />
                      </td>
                      <td>
                        <select value={r.weight >= 2 ? '2' : '1'} disabled={busy || !(OWNER_AREA || plan.features?.double_points)}
                          title={OWNER_AREA || plan.features?.double_points ? '' : 'Double points comes with the Foursome plan and up'}
                          onChange={(e) => run(() => api.patchSeasonRound(orgId, { event_id: r.event_id, weight: Number(e.target.value) }))}>
                          <option value="1">Normal</option>
                          <option value="2">Double</option>
                        </select>
                      </td>
                      <td>
                        <select value={r.standings_game || ''} disabled={busy || r.games.length === 0}
                          onChange={(e) => run(() => api.patchSeasonRound(orgId, { event_id: r.event_id, standings_game: e.target.value || null }))}>
                          <option value="">Automatic{r.auto_game ? ` (${(r.games.find(g => g.id === r.auto_game) || {}).label || r.auto_game})` : ''}</option>
                          {r.games.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
                        </select>
                      </td>
                      {leagues.length > 0 && (
                        <td>
                          <select value={r.season_id || ''} disabled={busy || !canLeague}
                            title={canLeague ? '' : 'Leagues come with the League plan'}
                            onChange={(e) => run(() => api.patchSeasonRound(orgId, { event_id: r.event_id, season_id: e.target.value || null }), 'League saved.')}>
                            <option value="">None</option>
                            {leagues.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                          </select>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="season-sub">Same player, different names</h3>
          <p className="season-hint" style={{ marginTop: 0 }}>
            One per line, like <code>Mike = Mike Smith</code>. The name on the left counts as the name on the right.
          </p>
          <div className="form-group">
            <textarea rows={3} value={aliasText} onChange={(e) => setAliasText(e.target.value)} placeholder="Mike = Mike Smith" />
          </div>
          <button className="btn btn-secondary btn-sm" disabled={busy}
            onClick={() => run(() => api.patchSeason(orgId, { aliases: aliasText }), 'Names saved.')}>Save names</button>
        </>
      )}
    </div>
  );
}
