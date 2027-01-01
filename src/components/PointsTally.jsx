import React, { useState } from 'react';
import { api } from '../api';
import { aloneWords } from '../lib/sides.js';
import { tallyGames, formatAmount, signedAmount, tallyText } from '../../functions/_settle.js';

// FL-21 points tally. The group's own record of who is up and who is down;
// Fairways Live never holds, collects or moves money (FL-29), so there are no
// pay links, handles or codes anywhere here.

const GAME_NAMES = { match_play: 'Match', skins: 'Skins', net_skins: 'Net skins', nassau: 'Nassau (each of front, back, overall)', wolf: 'Wolf' };

export function TallyView({ tally, eventName = '', compact = false }) {
  const [copied, setCopied] = useState(false);
  if (!tally) return null;
  const unit = tally.unit || 'points';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tallyText(tally, eventName));
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked: nothing to do */ }
  };
  return (
    <div className="pt-view" data-testid="points-tally">
      <ul className="pt-balances">
        {tally.balances.map((b) => (
          <li key={b.team_id} className={b.amount > 0 ? 'pt-up' : b.amount < 0 ? 'pt-down' : ''}>
            <span>{b.team_name}</span><strong>{signedAmount(b.amount, unit)}</strong>
          </li>
        ))}
      </ul>
      {!compact && (
        <>
          {tally.payments.length ? (
            <ol className="pt-payments">
              {tally.payments.map((p, i) => (
                <li key={i}>{p.from_name} to {p.to_name}: <strong>{formatAmount(p.amount, unit)}</strong></li>
              ))}
            </ol>
          ) : <p className="pt-note">All square.</p>}
          <ul className="pt-rules">{(tally.rules || []).map((r) => <li key={r}>{r}</li>)}</ul>
          <button type="button" className="btn btn-secondary btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy as text'}</button>
        </>
      )}
      <p className="pt-disclaimer">{tally.disclaimer} <a href="/terms">Terms</a></p>
    </div>
  );
}

// sides (FAIR-79): the two sides of a match, from roundResults().results.partners.
export function StakesPanel({ scorerToken, enabledGames, betConfig = {}, sides = null, onSaved }) {
  const games = tallyGames(enabledGames, !!sides);
  const start = betConfig.values || {};
  const [values, setValues] = useState(() => Object.fromEntries(games.map((g) => [g, start[g] != null ? String(start[g]) : ''])));
  const [unit, setUnit] = useState(betConfig.unit || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!games.length) return <p className="pt-note">This round has no skins, nassau or wolf to tally.</p>;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    const out = {};
    games.forEach((g) => { if (values[g] !== '') out[g] = Number(values[g]); });
    try {
      await api.saveMatchStakes(scorerToken, { values: out, unit: unit.trim() || null });
      setMsg('Saved');
      onSaved && onSaved();
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  };
  return (
    <form className="pt-stakes" onSubmit={save}>
      <p className="pt-note">Value per point for each game. Leave a game blank or 0 to leave it out.</p>
      {games.map((g) => (
        <label key={g}>
          <span>{GAME_NAMES[g]}</span>
          <input
            type="number" inputMode="decimal" min="0" max="1000" step="0.01"
            value={values[g]} onChange={(e) => setValues((v) => ({ ...v, [g]: e.target.value }))}
            aria-label={`${GAME_NAMES[g]} value per point`}
          />
        </label>
      ))}
      <label>
        <span>Unit (optional, like pts or $)</span>
        <input type="text" maxLength={3} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="points" />
      </label>
      {sides && aloneWords(sides.sides.map((s) => s.names), values, unit.trim()) && <p className="pt-note">{aloneWords(sides.sides.map((s) => s.names), values, unit.trim())}</p>}
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Save</button>
      {msg && <span className="pt-msg">{msg}</span>}
    </form>
  );
}
