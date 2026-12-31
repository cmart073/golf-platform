import { OWNER_AREA } from '../../area.js';
import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import { isPrivateGame } from '../../../functions/_game_guide.js';
import GameStandings from './GameStandings.jsx';
import { TallyView } from '../PointsTally.jsx';
import '../../styles/season.css';

/* ── Game settings card (FL-11 move). Settings state stays in EventDetail, since the
   go-live checklist, rules, Jeff Martin panel and scorecards read it too. ── */
export default function GameSettingsCard({
  eventId, event, teams, gameResults, tally = null, onUpdate, showToast,
  scoringMode, setScoringMode, scoringModeMeta, enabledGames, toggleGame, hasBBB,
  jmShowMulligans, setJmShowMulligans, showSideGamesOnLb, setShowSideGamesOnLb, saveGameSettings,
  skinsCarryover = true, setSkinsCarryover = () => {}, standings = true,
}) {
  // Private games (Jeff Martin): the owner sees them; anyone else only on an
  // event that was already saved with one, so it can be turned off.
  let savedGames = [];
  try { savedGames = JSON.parse(event?.enabled_games_json || '[]'); } catch { savedGames = []; }
  const showPrivate = OWNER_AREA || (Array.isArray(savedGames) && savedGames.some(isPrivateGame));
  const hasSkins = enabledGames.includes('skins') || enabledGames.includes('net_skins');
  const [gamePointTeam, setGamePointTeam] = useState('');
  const [gamePointHole, setGamePointHole] = useState(1);
  const [gamePointType, setGamePointType] = useState('bingo');
  const [gamePointValue, setGamePointValue] = useState(1);
  // FL-29: points tally (settle-up) switch, saved on its own in bet_config_json.
  const [settleOn, setSettleOn] = useState(null);
  const [settleBusy, setSettleBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.getBets(eventId).then((r) => { if (live) setSettleOn(!!r?.settle_allowed); }).catch(() => {});
    return () => { live = false; };
  }, [eventId]);
  const toggleSettle = async (next) => {
    setSettleBusy(true);
    try {
      const r = await api.setSettleEnabled(eventId, next);
      setSettleOn(!!r?.settle_allowed);
      showToast(next ? 'Points tally shown to the scorer' : 'Points tally hidden');
    } catch (e) { showToast('Error: ' + e.message); }
    setSettleBusy(false);
  };

  const saveGamePoint = async () => {
    if (!gamePointTeam) { showToast('Choose a team'); return; }
    try {
      await api.setGamePoint(eventId, {
        team_id: gamePointTeam,
        hole_number: parseInt(gamePointHole),
        game_type: gamePointType,
        points: Number(gamePointValue),
      });
      showToast('Side-game points saved');
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🎮 Game settings</h2>
      <div className="form-group">
        <label>Scoring mode</label>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <label style={{
            flex: '1 1 220px', padding: '0.6rem', border: '1px solid var(--slate-200)', borderRadius: 6,
            background: scoringMode === 'single' ? 'var(--green-50, #f0fdf4)' : 'white', cursor: 'pointer',
          }}>
            <input type="radio" checked={scoringMode === 'single'} onChange={() => setScoringMode('single')} />
            <strong style={{ marginLeft: 6 }}>Single scorer</strong>
            <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
              One link, one person enters every score for the group.
            </div>
          </label>
          <label style={{
            flex: '1 1 220px', padding: '0.6rem', border: '1px solid var(--slate-200)', borderRadius: 6,
            background: scoringMode === 'distributed' ? 'var(--green-50, #f0fdf4)' : 'white',
            cursor: scoringModeMeta.canUseDistributed ? 'pointer' : 'not-allowed',
            opacity: scoringModeMeta.canUseDistributed ? 1 : 0.5,
          }}>
            <input
              type="radio"
              checked={scoringMode === 'distributed'}
              disabled={!scoringModeMeta.canUseDistributed}
              onChange={() => setScoringMode('distributed')}
            />
            <strong style={{ marginLeft: 6 }}>Distributed</strong>
            <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>
              Each team's link enters their own scores.
              {!scoringModeMeta.canUseDistributed && <em> Not supported by current games.</em>}
            </div>
          </label>
        </div>
        <div style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: '0.4rem' }}>
          Suggested: <strong>{scoringModeMeta.inferred}</strong>
        </div>
      </div>
      <div className="form-group">
        <label>Enabled Games</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {[
            ['stroke_play', '⛳ Stroke Play'],
            ['match_play', '🥊 Match Play'],
            ['nassau', '💰 Nassau'],
            ['stableford', '⭐ Stableford'],
            ['skins', '🏆 Skins'],
            ['net_skins', '🏆 Net Skins'],
            ['wolf', '🐺 Wolf'],
            ['nine_points', '🎯 9 Points (Nines)'],
            ['bingo_bango_bongo', '🎲 Bingo Bango Bongo'],
            ['jeff_martin', '🎖️ Jeff Martin'],
          ].filter(([key]) => showPrivate || !isPrivateGame(key)).map(([key, label]) => (
            <label key={key} style={{ display: 'inline-flex', gap: '0.35rem', alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={key === 'bingo_bango_bongo' ? hasBBB : enabledGames.includes(key)}
                onChange={(e) => toggleGame(key, e.target.checked)}
              />
              {label}
            </label>
          ))}
        </div>
      </div>

      {hasSkins && (
        <div className="form-group">
          <label>Skins ties</label>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.9rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={skinsCarryover}
              onChange={(e) => setSkinsCarryover(e.target.checked)}
              style={{ marginTop: '0.15rem' }}
            />
            <span>
              Ties carry over to the next hole
              <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.1rem' }}>
                {skinsCarryover
                  ? 'A tied hole adds its skin to the next hole.'
                  : 'Off: a tied hole pays nobody. Each hole is worth 1 skin.'}
              </div>
            </span>
          </label>
        </div>
      )}

      {enabledGames.includes('jeff_martin') && (
        <div className="jm-options" style={{ marginBottom: '1rem' }}>
          <div className="jm-options-label">🎖️ Jeff Martin options</div>
          <label className="jm-options-toggle">
            <input
              type="checkbox"
              checked={jmShowMulligans}
              onChange={(e) => setJmShowMulligans(e.target.checked)}
            />
            <span>Show mulligan tracker on scorecard pages</span>
            <span className="jm-options-hint">
              {jmShowMulligans
                ? 'Scorers can log mulligans per player from the score-entry page.'
                : 'Mulligans become honor-system only — the rule is still listed in the rules card, but no widget appears.'}
            </span>
          </label>
        </div>
      )}

      {/* Leaderboard display options */}
      <div className="form-group" style={{ marginTop: '0.75rem' }}>
        <label>Leaderboard display</label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.9rem', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showSideGamesOnLb}
            onChange={(e) => setShowSideGamesOnLb(e.target.checked)}
            style={{ marginTop: '0.15rem' }}
          />
          <span>
            Show side game results on public leaderboard
            <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.1rem' }}>
              {showSideGamesOnLb
                ? 'Skins, stroke play standings, and other game results are visible to players on the leaderboard.'
                : 'The leaderboard shows team rankings only — side game results are hidden from the public view.'}
            </div>
          </span>
        </label>
      </div>

      <div className="form-group" style={{ marginTop: '0.75rem' }}>
        <label>Points tally</label>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.9rem', cursor: settleOn == null || settleBusy ? 'default' : 'pointer' }}>
          <input
            type="checkbox"
            data-testid="settle-switch"
            checked={!!settleOn}
            disabled={settleOn == null || settleBusy}
            onChange={(e) => toggleSettle(e.target.checked)}
            style={{ marginTop: '0.15rem' }}
          />
          <span>
            Show the points tally (settle-up) to the scorer
            <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.1rem' }}>
              Off for charity and outing events. Groups use it to keep score on side games. Saves right away.
            </div>
          </span>
        </label>
      </div>

      <button className="btn btn-primary btn-sm" onClick={saveGameSettings}>Save Game Settings</button>

      {hasBBB && (
        <div style={{ marginTop: '1rem', borderTop: '1px solid var(--slate-200)', paddingTop: '1rem' }}>
          <h3 style={{ fontSize: '0.95rem' }}>Manual Side-Game Points (Bingo / Bango / Bongo)</h3>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <label className="input-label">Team</label>
              <select value={gamePointTeam} onChange={(e) => setGamePointTeam(e.target.value)}>
                <option value="">Select team...</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.team_name}</option>)}
              </select>
            </div>
            <div>
              <label className="input-label">Hole</label>
              <input type="number" min="1" max={event.holes} value={gamePointHole} onChange={(e) => setGamePointHole(e.target.value)} />
            </div>
            <div>
              <label className="input-label">Game</label>
              <select value={gamePointType} onChange={(e) => setGamePointType(e.target.value)}>
                {['bingo', 'bango', 'bongo'].filter((g) => enabledGames.includes(g)).map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="input-label">Points</label>
              <input type="number" step="0.5" value={gamePointValue} onChange={(e) => setGamePointValue(e.target.value)} />
            </div>
            <button className="btn btn-secondary btn-sm" onClick={saveGamePoint}>Save Points</button>
          </div>
        </div>
      )}

      {standings && <GameStandings gameResults={gameResults} />}
      {standings && tally && (
        <div className="pt-card">
          <h3>{tally.title} (set by the group's scorer)</h3>
          <TallyView tally={tally} eventName={event?.name || ''} />
        </div>
      )}
    </div>
  );
}
