import React from 'react';
import { presetsFor } from '../../../functions/_game_guide.js';
import { GuideToggle } from '../../components/GameGuide';
import PlanLimitNote from '../../components/PlanLimitNote.jsx';

const GROUPS = [
  ['outing', 'Outings and tournaments', 'Big fields, team links, live leaderboard.'],
  ['friends', 'Rounds with friends', 'One phone scores the group. Side games: skins, wolf, nassau and more.'],
  ['custom', 'Something else', ''],
];

export default function PresetStep({ selected, onPick, isLocked = () => false, limit = null, showPrivate = false }) {
  // Private games show for the owner only (_game_guide.js PRIVATE_PRESETS).
  const presets = presetsFor(showPrivate);
  return (
    <section className="wiz-section">
      <header className="wiz-section-head">
        <h2>What are you running?</h2>
      </header>
      <p className="wiz-hint" style={{ marginTop: '-0.5rem' }}>
        Pick the closest match. You can change games and settings on the next screens.
      </p>
      <PlanLimitNote error={limit} />
      {GROUPS.map(([group, title, sub]) => (
        <div key={group} className="wiz-preset-group">
          <div className="wiz-preset-group-head">
            <h3>{title}</h3>
            {sub && <span>{sub}</span>}
          </div>
          <div className="wiz-preset-grid">
            {presets.filter((p) => p.group === group).map((p) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                className={`wiz-preset-card ${selected === p.id ? 'on' : ''} ${isLocked(p) ? 'locked' : ''}`}
                aria-disabled={isLocked(p) || undefined}
                onClick={() => onPick(p)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(p); } }}
              >
                <div className="wiz-preset-top">
                  <span className="wiz-fmt-icon">{p.icon}</span>
                  <span className="wiz-preset-size">
                    {p.team_size === 1 ? 'Individual' : `Teams of ${p.team_size}`}
                  </span>
                </div>
                <div className="wiz-fmt-name">{p.label}{isLocked(p) && <span className="plan-chip">Outing plan</span>}</div>
                <div className="wiz-fmt-desc">{p.blurb}</div>
                {p.id !== 'custom' && <GuideToggle guideKey={p.rules_key} label="Rules" />}
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
