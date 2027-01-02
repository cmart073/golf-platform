import React, { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import UpgradeRequest from '../components/UpgradeRequest';
import HoleStats from '../components/HoleStats';
import { groupScorerToken } from '../lib/freeRound';
import { keepRound } from '../group/useGroup';
import '../styles/season.css';
import HelpLine from '../components/HelpLine.jsx';
import { useNoindex } from '../hooks/useNoindex';
import { FreeExpired, FreeHeldLine } from '../components/FreeRetention';
import { usePageTitle } from '../lib/usePageTitle.js';

// Public season standings for a golf group: points table, each player's
// rounds, rivalries and partners, and the rounds that counted.

// Every upgrade link opens one panel tied to this group (FL-15).
const UpgradeContext = React.createContext(() => {});

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// A card with a hole missing in stroke play has no place.
function place({ pos, tied, no_place: none }) { return none ? 'No place' : `${tied ? 'T' : ''}${ordinal(pos)}`; }

function FormDots({ form }) {
  if (!form?.length) return <span className="muted">–</span>;
  return (
    <span className="ss-form" aria-label="Last five finishes">
      {form.map((f, i) => {
        const cls = f.pos === 1 ? 'ss-dot-win' : f.pos === f.field ? 'ss-dot-last' : 'ss-dot-mid';
        return <span key={i} className={`ss-dot ${cls}`} title={`${place(f)} of ${f.field}`} />;
      })}
    </span>
  );
}

function Locked({ title, children }) {
  const openUpgrade = React.useContext(UpgradeContext);
  return (
    <div className="ss-locked">
      <div className="ss-locked-blur" aria-hidden="true">{children}</div>
      <div className="ss-locked-msg">
        <strong>{title}</strong>
        <span>Comes with the Foursome plan and up.</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={openUpgrade}>Upgrade the group</button>
      </div>
    </div>
  );
}

function PlayerPanel({ p, orgSlug, onClose }) {
  const fakeRows = [['Rival A', '3–1'], ['Rival B', '2–2'], ['Rival C', '1–2']];
  return (
    <div className="ss-panel" role="dialog" aria-label={`${p.name} season`}>
      <div className="ss-panel-head">
        <div>
          <div className="ss-panel-pos">{ordinal(p.pos)} place</div>
          <h2>{p.name}</h2>
          <div className="ss-panel-stats">
            <span><strong>{p.points}</strong> pts</span>
            <span><strong>{p.rounds}</strong> rounds</span>
            <span><strong>{p.wins}</strong> wins</span>
            {p.beat_pct != null && <span><strong>{p.beat_pct}%</strong> of the field beaten</span>}
          </div>
        </div>
        <button className="ss-close" onClick={onClose} aria-label="Close">×</button>
      </div>

      <h3>Rounds</h3>
      <ul className="ss-history">
        {p.history.map((h, i) => (
          <li key={`${h.event_id}-${i}`}>
            <div className="ss-hist-main">
              <span className="ss-hist-place">{place(h)}<small> of {h.field}</small></span>
              <span className="ss-hist-name">
                {h.slug ? <Link to={`/o/${orgSlug}/e/${h.slug}`}>{h.name}</Link> : h.name}
                <small>{h.date || ''} · {h.game_label}{h.partners?.length ? ` · with ${h.partners.join(', ')}` : ''}{h.weight > 1 ? ' · double points' : ''}</small>
              </span>
            </div>
            <span className="ss-hist-pts">+{h.points}</span>
          </li>
        ))}
      </ul>

      <h3>Head to head</h3>
      {p.locked ? (
        <Locked title="See who you beat and who owns you">
          <table className="ss-mini"><tbody>{fakeRows.map(r => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td></tr>)}</tbody></table>
        </Locked>
      ) : p.rivals.length === 0 ? (
        <p className="muted">No head-to-head rounds yet.</p>
      ) : (
        <table className="ss-mini">
          <thead><tr><th>Against</th><th>Won</th><th>Lost</th><th>Tied</th></tr></thead>
          <tbody>
            {p.rivals.map(r => (
              <tr key={r.key}><td>{r.name}</td><td>{r.w}</td><td>{r.l}</td><td>{r.t}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Partners</h3>
      {p.locked ? (
        <Locked title="See your best partner">
          <table className="ss-mini"><tbody>{fakeRows.slice(0, 2).map(r => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td></tr>)}</tbody></table>
        </Locked>
      ) : p.partners.length === 0 ? (
        <p className="muted">No team rounds yet.</p>
      ) : (
        <table className="ss-mini">
          <thead><tr><th>Partner</th><th>Rounds</th><th>Wins</th></tr></thead>
          <tbody>
            {p.partners.map(r => (
              <tr key={r.key}><td>{r.name}</td><td>{r.rounds}</td><td>{r.wins}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function SeasonStandings() {
  const { orgSlug } = useParams();
  useNoindex(true);
  // FL-51: a league's own link is /o/:org/season?season=<id>.
  const [seasonId, setSeasonIdState] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('season') || ''; } catch { return ''; }
  });
  const setSeasonId = (id) => {
    setSeasonIdState(id);
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('season', id); else url.searchParams.delete('season');
      window.history.replaceState(null, '', url);
    } catch { /* keep the page working without history */ }
  };
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [upgrading, setUpgrading] = useState(false);
  const [rematching, setRematching] = useState(null); // FL-18
  const [rematchError, setRematchError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    api.getPublicSeason(orgSlug, seasonId || undefined)
      .then(d => { if (alive) { setData(d); setError(''); } })
      .catch(e => { if (alive) setError(e.expired ? 'expired' : e.status === 404 ? 'This group has no season standings yet.' : "The standings didn't load. Check your connection and try again."); });
    return () => { alive = false; };
  }, [orgSlug, seasonId]);

  usePageTitle(data?.org?.name ? `${data.org.name} · ${data.season?.name || 'Season'}` : 'Season');

  if (error === 'expired') return <FreeExpired />;
  if (error) return <div className="page-shell"><div className="card"><p style={{ margin: 0 }}>{error}</p><p style={{ margin: '0.75rem 0 0' }}><Link to="/">Go to Fairways Live</Link></p></div></div>;
  if (!data) return <div className="page-shell"><div className="loading">Loading standings...</div></div>;

  const { org, plan, seasons, season, standings, rounds } = data;
  const brand = org.brand_color || undefined;
  const openPlayer = open ? standings.find(p => p.key === open) : null;
  const lockedAllTime = !plan.extras;
  // Only Free groups ask here; a paid group over its cap still sees the plan list.
  const canUpgrade = plan.id === 'group_free';
  const openUpgrade = () => { setOpen(null); setUpgrading(true); };
  // FL-18: Rematch on any finished round, only on a phone that holds this
  // group's scorecard link (the season page itself is public). The server
  // checks the round belongs to the same group and that the plan allows it.
  const myScorer = groupScorerToken(orgSlug);
  const rematch = async (slug) => {
    setRematching(slug); setRematchError('');
    try {
      const r = await api.matchRound(myScorer, 'rematch', { source_slug: slug });
      keepRound(orgSlug, r);
      navigate(r.scorer_url);
    } catch (e) {
      setRematchError(e.message || "That didn't go through. Please try again.");
    } finally { setRematching(null); }
  };

  return (
    <UpgradeContext.Provider value={openUpgrade}>
    <div className="page-shell ss-page" style={{ maxWidth: 860 }}>
      <div className="lb-header ss-header">
        {org.logo_url && <img src={org.logo_url} alt="" className="ss-logo" />}
        <div className="lb-org" style={brand ? { color: brand } : undefined}>{org.name}</div>
        <h1 className="lb-title" style={brand ? { color: brand } : undefined}>{season?.name || 'Season'} standings</h1>
        <div className="ss-picker">
          {seasons.map(s => (
            s.locked ? (
              <button key={s.id} type="button" className="ss-chip ss-chip-locked" onClick={openUpgrade} title="Past seasons come with a paid plan">🔒 {s.name}</button>
            ) : (
              <button key={s.id} className={`ss-chip ${season?.id === s.id ? 'active' : ''}`} onClick={() => { setOpen(null); setSeasonId(s.id); }}>{s.league ? `League: ${s.name}` : s.name}</button>
            )
          ))}
          {lockedAllTime ? (
            <button type="button" className="ss-chip ss-chip-locked" onClick={openUpgrade} title="All-time standings come with a paid plan">🔒 All time</button>
          ) : (
            <button className={`ss-chip ${season?.id === 'all' ? 'active' : ''}`} onClick={() => { setOpen(null); setSeasonId('all'); }}>All time</button>
          )}
        </div>
      </div>

      {canUpgrade && (data.free_held_until ? (
        <FreeHeldLine until={data.free_held_until} />
      ) : (
        <p className="free-kept ss-free-kept" style={{ fontSize: '0.85rem', margin: '0.5rem 0', textAlign: 'center' }}>
          Free rounds are kept 72 hours after the last score. Upgrade to keep your season.{' '}
          <button type="button" className="ss-link" onClick={openUpgrade}>Upgrade</button>
        </p>
      ))}

      {upgrading && <UpgradeRequest orgSlug={orgSlug} groupName={org.name} currentPlan={org.group_plan || 'group_free'} onClose={() => setUpgrading(false)} />}

      {data.over_limit && (
        <div className="ss-banner">
          {data.player_count} players have played this season, and the {plan.name} plan covers {plan.players}.{' '}
          {canUpgrade ? <button type="button" className="ss-link" onClick={openUpgrade}>Upgrade the group</button> : <a href="/pricing">See group plans</a>}
        </div>
      )}

      <div className="ss-rule"><strong>How points work.</strong> {season?.rule}</div>

      {standings.length === 0 ? (
        <>
          <div className="card empty-state">{season?.league ? 'No league rounds yet.' : 'No finished rounds this season yet. Play one and the table fills in.'}</div>
          {data.waiting?.length > 0 && (
            <table className="ss-table ss-waiting">
              <thead><tr><th>Player</th><th className="num">Pts</th></tr></thead>
              <tbody>{data.waiting.map((n) => <tr key={n}><td className="ss-name">{n}</td><td className="num ss-pts">0</td></tr>)}</tbody>
            </table>
          )}
        </>
      ) : (
        <div className="ss-table-wrap">
          <table className="ss-table">
            <thead>
              <tr><th>#</th><th>Player</th><th className="num">Pts</th><th className="num">Rds</th><th className="num">Wins</th><th className="num hide-sm">Beat %</th><th className="hide-sm">Form</th></tr>
            </thead>
            <tbody>
              {standings.map(p => (
                <tr key={p.key} className={p.pos === 1 ? 'ss-lead' : ''} onClick={() => setOpen(p.key)} tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') setOpen(p.key); }}>
                  <td className="ss-pos">{p.pos}</td>
                  <td className="ss-name">{p.name}{season?.best_rounds > 0 && p.counted_rounds < p.rounds ? <small> best {p.counted_rounds}</small> : null}</td>
                  <td className="num ss-pts">{p.points}</td>
                  <td className="num">{p.rounds}</td>
                  <td className="num">{p.wins}</td>
                  <td className="num hide-sm">{p.beat_pct == null ? '–' : `${p.beat_pct}%`}</td>
                  <td className="hide-sm"><FormDots form={p.form} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ss-tap">Tap a player for their rounds, rivals and partners.</p>
        </div>
      )}

      {openPlayer && <PlayerPanel p={openPlayer} orgSlug={orgSlug} onClose={() => setOpen(null)} />}

      {myScorer && (
        <p className="ss-group"><Link className="btn btn-primary" to={`/group/${myScorer}${canUpgrade ? '' : '/start'}`}>{canUpgrade ? 'Our group page' : standings.length ? 'Start the next round' : 'Play the first round'}</Link>{!canUpgrade && <Link to={`/group/${myScorer}`}>Our group page</Link>}</p>
      )}

      {rounds.length > 0 && (
        <>
          <h2 className="ss-h2">Rounds</h2>
          {rematchError && <div className="ss-banner">{rematchError}</div>}
          <ul className="ss-rounds">
            {rounds.map(r => {
              const winners = r.entries.filter(e => e.pos === 1 && !e.no_place);
              return (
                <li key={r.event_id}>
                  <div>
                    <div className="ss-round-name">
                      {r.slug ? <Link to={`/o/${orgSlug}/e/${r.slug}`}>{r.name}</Link> : r.name}
                      {r.weight > 1 && <span className="ss-badge">Double points</span>}
                    </div>
                    <small>{r.date || ''} · {r.game_label} · {r.field} {r.field === 1 ? 'entry' : 'entries'}</small>
                  </div>
                  <div className="ss-round-actions">
                    <div className="ss-round-win">
                      🏆 {winners.map(w => w.team_name).join(' & ') || '–'}
                    </div>
                    {myScorer && r.slug && (canUpgrade ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={openUpgrade} title="Rematches come with a paid plan">🔒 Rematch</button>
                    ) : (
                      <button type="button" className="btn btn-primary btn-sm" disabled={!!rematching} onClick={() => rematch(r.slug)}>
                        {rematching === r.slug ? 'Starting…' : 'Rematch'}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/* Course stats (FL-33): paid groups; Free sees a locked line. */}
      {Array.isArray(data.course_stats) && data.course_stats.length > 0 && (
        <>
          <h2 className="ss-h2">Course stats</h2>
          {data.course_stats.map(c => (
            <div key={c.course} className="card ss-course-stats">
              <div className="ss-round-name">{c.course}</div>
              <small>{c.rounds} {c.rounds === 1 ? 'round' : 'rounds'} this season</small>
              <HoleStats stats={c} />
            </div>
          ))}
        </>
      )}
      {data.course_stats_locked && rounds.length > 0 && (
        <div className="ss-rule ss-course-locked">
          <strong>Course stats come with Foursome.</strong> See your hardest and easiest holes across the season.{' '}
          {canUpgrade && <button type="button" className="ss-link" onClick={openUpgrade}>Upgrade the group</button>}
        </div>
      )}

      <p className="ss-foot">Scored live with <a href="/">Fairways Live</a>.</p>
      <HelpLine />
    </div>
    </UpgradeContext.Provider>
  );
}
