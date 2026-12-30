import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import { GuideToggle } from '../../components/GameGuide';
import { guideKeyForGame, GAME_GUIDE, isPrivateGame } from '../../../functions/_game_guide.js';
import { listFormatsForUI } from '../../../functions/_format_registry.js';

const GAME_TITLE = (k) => (GAME_GUIDE[k]?.title || k).toLowerCase();

// Games step. Game cards with how-to-play rules, the scoring setup in
// plain words, and the handicap switch. The area's API /formats tells us which
// scoring setups the picked games support.

const ICONS = {
  stroke_play: '⛳', match_play: '🥊', skins: '🏆', bingo: '🎲',
  nassau: '💰', wolf: '🐺', nine_points: '🎯', jeff_martin: '🎖️',
  stableford: '⭐', net_skins: '🏆',
};

export default function FormatStep({ data, setData, showPrivate = false }) {
  // Start from the bundled registry so the cards show at once (and offline);
  // the API answer replaces it.
  const [formats, setFormats] = useState(() => listFormatsForUI({ showPrivate }));
  const [meta, setMeta] = useState({ canUseDistributed: true });

  const games = data.enabled_games;
  const hasBBB = ['bingo', 'bango', 'bongo'].every((g) => games.includes(g));

  useEffect(() => {
    api.getFormats(games).then((res) => {
      if (res.formats?.length) setFormats(res.formats);
      setMeta({ canUseDistributed: res.can_use_distributed !== false });
      if (res.can_use_distributed === false) {
        setData((d) => (d.scoring_mode === 'distributed' ? { ...d, scoring_mode: 'single' } : d));
      }
    }).catch(() => {});
  }, [games.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleGame = (key) => {
    setData((d) => {
      const set = new Set(d.enabled_games);
      const bbbOn = ['bingo', 'bango', 'bongo'].every((g) => set.has(g));
      if (key === 'bingo_bango_bongo') {
        ['bingo', 'bango', 'bongo'].forEach((g) => (bbbOn ? set.delete(g) : set.add(g)));
      } else if (set.has(key)) {
        set.delete(key);
      } else {
        set.add(key);
        // Picking a game swaps out any game it can't run with (either way).
        const byId = Object.fromEntries(formats.map((f) => [f.id, f]));
        for (const other of Array.from(set)) {
          if (other === key) continue;
          if (byId[key]?.conflicts_with?.includes(other) || byId[other]?.conflicts_with?.includes(key)) set.delete(other);
        }
      }
      return { ...d, enabled_games: Array.from(set) };
    });
  };

  // Private games (Jeff Martin) only for the owner (the API filters too).
  const visible = formats.filter((f) => !['bango', 'bongo'].includes(f.id) && (showPrivate || !isPrivateGame(f.id)));
  const main = visible.filter((f) => !f.is_side_game);
  const side = visible.filter((f) => f.is_side_game);

  const card = (f) => {
    const isBBB = f.id === 'bingo';
    const checked = isBBB ? hasBBB : games.includes(f.id);
    // Conflicting games are swapped on tap (see toggleGame), so no card is locked.
    const swaps = !checked && games.some((g) => f.conflicts_with.includes(g) || formats.find((x) => x.id === g)?.conflicts_with?.includes(f.id));
    const conflicted = false;
    const sides = f.sides;
    const sideText = sides
      ? (sides.ideal ? `Usually ${sides.ideal} · ${sides.min} or more can play` : sides.min > 1 ? `${sides.min} or more players or teams` : 'Any field size')
      : '';
    return (
      <div
        key={f.id}
        role="button"
        tabIndex={0}
        aria-pressed={checked}
        aria-disabled={conflicted}
        className={`wiz-format-card ${checked ? 'on' : ''} ${conflicted ? 'disabled' : ''}`}
        onClick={() => !conflicted && toggleGame(isBBB ? 'bingo_bango_bongo' : f.id)}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !conflicted) { e.preventDefault(); toggleGame(isBBB ? 'bingo_bango_bongo' : f.id); } }}
      >
        <div className="wiz-fmt-top">
          <span className="wiz-fmt-icon">{ICONS[f.id] || '🏌️'}</span>
          <span className={`wiz-fmt-check ${checked ? 'on' : ''}`} aria-hidden>{checked ? '✓' : ''}</span>
        </div>
        <div className="wiz-fmt-name">{isBBB ? 'Bingo Bango Bongo' : f.label}</div>
        <div className="wiz-fmt-desc">{f.guide?.summary || f.description}</div>
        {sideText && <div className="wiz-fmt-badge">{sideText}</div>}
        {swaps && <div className="wiz-fmt-badge">Tap to use this as your main game instead</div>}
        <GuideToggle guideKey={guideKeyForGame(f.id)} label="Rules" skinsCarryover={data.skins_carryover !== false} />
      </div>
    );
  };

  return (
    <section className="wiz-section">
      <header className="wiz-section-head">
        <h2>Games</h2>
        <span className="wiz-section-aside">Pick one main game. Add side games if you want them.</span>
      </header>

      {data.rules_key && !games.some((g) => guideKeyForGame(g) === data.rules_key) && (
        <div className="wiz-format-rules">
          <GuideToggle guideKey={data.rules_key} label={`How a ${GAME_TITLE(data.rules_key)} works`} />
          {data.balls_counted ? (
            <div className="wiz-row" style={{ alignItems: 'center' }}>
              <label className="wiz-field" style={{ maxWidth: 260 }}>
                <span>Scores that count on each hole</span>
                <select value={data.balls_counted}
                  onChange={(e) => setData((d) => ({ ...d, balls_counted: Number(e.target.value) }))}>
                  {[1, 2, 3].filter((n) => n < Math.max(2, Number(data.team_size) || 2) || n === 1).map((n) => (
                    <option key={n} value={n}>{n === 1 ? 'Best 1 score' : `Best ${n} scores added`}</option>
                  ))}
                </select>
              </label>
              <div className="wiz-hint">Players enter their own scores. The app adds the lowest ones for the team.</div>
            </div>
          ) : (
            <div className="wiz-hint">Teams post one score per hole. The leaderboard ranks them by that score.</div>
          )}
        </div>
      )}

      <h3 className="wiz-sub">Main game</h3>
      <div className="wiz-format-grid">{main.map(card)}</div>

      {side.length > 0 && (
        <>
          <h3 className="wiz-sub">Side games</h3>
          <div className="wiz-format-grid">{side.map(card)}</div>
        </>
      )}

      {(games.includes('skins') || games.includes('net_skins')) && (
        <label className="wiz-switch">
          <input
            type="checkbox"
            checked={data.skins_carryover !== false}
            onChange={(e) => setData((d) => ({ ...d, skins_carryover: e.target.checked }))}
          />
          <span>
            <strong>Skins ties carry over to the next hole</strong>
            <span className="muted"> {data.skins_carryover !== false
              ? 'A tied hole adds its skin to the next hole.'
              : 'Off: a tied hole pays nobody. Each hole is worth 1 skin.'}</span>
          </span>
        </label>
      )}

      <h3 className="wiz-sub">Who enters scores?</h3>
      <div className="wiz-mode-row">
        <button
          type="button"
          className={`wiz-mode-card ${data.scoring_mode === 'distributed' ? 'on' : ''} ${!meta.canUseDistributed ? 'disabled' : ''}`}
          disabled={!meta.canUseDistributed}
          onClick={() => setData((d) => ({ ...d, scoring_mode: 'distributed' }))}
        >
          <div className="wiz-mode-title">📱 Each team on its own phone</div>
          <div className="wiz-mode-desc">
            Every team gets its own link or QR code. Best for outings and big fields.
            {!meta.canUseDistributed && <em> Your games need one scorer for the group.</em>}
          </div>
        </button>
        <button
          type="button"
          className={`wiz-mode-card ${data.scoring_mode === 'single' ? 'on' : ''}`}
          onClick={() => setData((d) => ({ ...d, scoring_mode: 'single' }))}
        >
          <div className="wiz-mode-title">👤 One scorer for the group</div>
          <div className="wiz-mode-desc">One person enters every score. Needed for Wolf, Nassau and other group games.</div>
        </button>
      </div>

      <label className="wiz-switch">
        <input
          type="checkbox"
          checked={!!data.use_handicaps}
          onChange={(e) => setData((d) => ({ ...d, use_handicaps: e.target.checked }))}
        />
        <span>
          <strong>Use handicaps</strong>
          <span className="muted"> Enter strokes for each {data.team_size === 1 ? 'player' : 'team'} on the next step. Net scores show on the leaderboard.</span>
        </span>
      </label>
    </section>
  );
}
