import React from 'react';
import { gameLabel, gameStat } from './format.jsx';
import { gameSections } from '../../lib/gameView.js';

/* ── Current game standings (FL-11 move) ── */
export default function GameStandings({ gameResults }) {
  return (
    <div style={{ marginTop: '1rem' }}>
      <h3 style={{ fontSize: '0.95rem' }}>Current Game Standings</h3>
      {Object.keys(gameResults || {}).length === 0 ? (
        <div className="empty-state">No game standings yet.</div>
      ) : (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          {Object.entries(gameResults).map(([game, data]) => {
            // ── Skins: rich per-hole breakdown ──────────────────────────
            if (game === 'skins') {
              const summary = Array.isArray(data) ? data : [];
              const detail = Array.isArray(gameResults.skins_detail) ? gameResults.skins_detail : [];
              const unresolvedCarry = gameResults.skins_unresolved_carry || 0;
              const totalSkins = summary.reduce((s, r) => s + r.skins_won, 0);
              return (
                <div key={game} className="card" style={{ padding: '0.75rem' }}>
                  <div style={{ fontWeight: 700, marginBottom: '0.75rem', fontSize: '0.95rem' }}>🏆 Skins</div>

                  {/* Summary totals */}
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                    {summary.filter(r => r.skins_won > 0).map(r => (
                      <span key={r.team_id} style={{
                        background: 'var(--green-50)', border: '1px solid var(--green-200)',
                        borderRadius: 6, padding: '0.2rem 0.6rem', fontSize: '0.82rem', fontWeight: 600,
                        color: 'var(--green-800)',
                      }}>
                        {r.team_name} · {r.skins_won} skin{r.skins_won !== 1 ? 's' : ''}
                      </span>
                    ))}
                    {totalSkins === 0 && <span style={{ color: 'var(--slate-400)', fontSize: '0.85rem' }}>No skins won yet</span>}
                  </div>

                  {/* Per-hole breakdown */}
                  {detail.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '0.4rem' }}>
                      {detail.map(h => {
                        const won    = h.status === 'won';
                        const tied   = h.status === 'tied';
                        const pending = h.status === 'pending';
                        return (
                          <div key={h.hole_number} style={{
                            borderRadius: 6, padding: '0.4rem 0.55rem', fontSize: '0.78rem',
                            border: won
                              ? '1px solid var(--green-300, #86efac)'
                              : tied
                              ? '1px solid var(--amber-300, #fcd34d)'
                              : '1px solid var(--slate-200)',
                            background: won
                              ? 'var(--green-50, #f0fdf4)'
                              : tied
                              ? '#fffbeb'
                              : 'var(--slate-50)',
                          }}>
                            <div style={{ fontWeight: 700, color: 'var(--slate-600)', marginBottom: '0.15rem' }}>
                              Hole {h.hole_number}
                              {h.carry_pot > 1 && won && (
                                <span style={{ marginLeft: '0.3rem', fontSize: '0.7rem', color: 'var(--green-700)', fontWeight: 600 }}>
                                  ×{h.carry_pot}
                                </span>
                              )}
                            </div>
                            {won && (
                              <div style={{ color: 'var(--green-800)', fontWeight: 600 }}>
                                🏆 {h.winner_team_name}
                                {h.winner_score != null && (
                                  <span style={{ fontWeight: 400, color: 'var(--green-700)', marginLeft: '0.25rem' }}>
                                    ({h.winner_score})
                                  </span>
                                )}
                              </div>
                            )}
                            {tied && (
                              <div style={{ color: '#92400e' }}>
                                {h.is_carryover === false ? '🤝 Tied, no skin' : '🤝 Tied → carry'}
                                {h.is_carryover !== false && h.carry_pot > 1 && (
                                  <span style={{ marginLeft: '0.3rem', color: 'var(--amber-700, #b45309)', fontWeight: 600 }}>
                                    (pot: {h.carry_pot})
                                  </span>
                                )}
                              </div>
                            )}
                            {pending && (
                              <div style={{ color: 'var(--slate-400)' }}>Pending</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {unresolvedCarry > 0 && (
                    <div style={{
                      marginTop: '0.6rem', fontSize: '0.82rem', fontWeight: 600,
                      color: '#92400e', background: '#fffbeb',
                      border: '1px solid var(--amber-300, #fcd34d)',
                      borderRadius: 6, padding: '0.35rem 0.6rem',
                    }}>
                      ⚠ {unresolvedCarry} skin{unresolvedCarry !== 1 ? 's' : ''} unresolved — final hole(s) tied
                    </div>
                  )}
                </div>
              );
            }

            return null;
          })}
          {gameSections(gameResults).filter(({ game, parts }) => game !== 'skins' || parts.some((p) => p.press)).map(({ game, parts }) => (
            <div key={`s-${game}`} className="card" style={{ padding: '0.75rem' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>{gameLabel(game)}{game === 'skins' ? ', presses' : ''}</div>
              {parts.filter((p) => game !== 'skins' || p.press).map((p) => (
                <div key={p.key} style={{ marginBottom: '0.5rem', fontSize: '0.9rem' }}>
                  {p.label && <div style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--slate-500)' }}>{p.label}</div>}
                  {p.rows.map((r) => <div key={r.team_id}>{r.place === '–' ? r.place : `${r.place}.`} {r.team_name}: {game === 'stroke_play' ? gameStat(game, r) : r.text}</div>)}
                </div>
              ))}
              {game === 'wolf' && gameResults.wolf.picks?.length > 0 && (
                <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.5rem' }}>
                  {gameResults.wolf.picks.map((p) => <div key={p.hole_number}>Hole {p.hole_number}: {p.wolf_name} → {p.partner_name}</div>)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
