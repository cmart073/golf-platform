// FL-86: what a Trip pass sees on a finished day: start the next day right
// here, open the one that's already on, or hear in plain words that the trip
// is done. The server decides (functions/_trip.js); this only shows it.
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { STANDARD_PARS } from '../../functions/_free_start.js';
import { shortDate } from '../../functions/_pricing.js';

export default function TripDays({ trip, scorerToken, holes, teams = [], locked, refresh }) {
  const { day, days, next } = trip;
  // The server's date until they pick one: the panel can open a moment before
  // the newest answer is in.
  const [picked, setDate] = useState(null);
  const date = picked ?? next?.date ?? '';
  const [other, setOther] = useState(false);
  const [course, setCourse] = useState('');
  const [count, setCount] = useState(holes === 9 ? 9 : 18);
  const [pars, setPars] = useState(STANDARD_PARS);
  const [strokes, setStrokes] = useState({}); // { team id: typed }, only what they changed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  if (next?.scorer_url) return <NextDayLink next={next} />;
  if (!next || next.problem) return <p>{next?.message}</p>;
  if (locked) return null; // the invoice line above says why

  // 18 holes yesterday and nine today, or the other way round: the same strokes
  // fall on another number of holes. Say it and let them change it.
  const given = other && count !== holes ? teams.filter((t) => Number(t.handicap_strokes)) : [];

  const start = async () => {
    if (other && !course.trim()) { setError('Add the course name'); return; }
    setBusy(true); setError('');
    try {
      const r = await api.matchRound(scorerToken, 'next_day', {
        date, ...(other ? { course: { name: course, pars: pars.slice(0, count) } } : {}),
        ...(given.some((t) => strokes[t.id] != null) ? { strokes: Object.fromEntries(given.filter((t) => strokes[t.id] != null).map((t) => [t.id, Number(strokes[t.id]) || 0])) } : {}),
      });
      window.scrollTo(0, 0);
      navigate(r.scorer_url);
    } catch (e) {
      setError(e.fromServer ? e.message : 'No signal. Try again in a moment.');
      setBusy(false);
      // The answer may have been lost on the way: the card then links the new day.
      refresh();
    }
  };

  return (
    <>
      <p><strong>Day {day} is in.</strong> Start Day {next.day} with the same players and teams. Your Trip pass covers up to {days} days, the last by {shortDate(next.max)}.</p>
      <label className="ms-trip-field">Day {next.day} date
        <input type="date" value={date} min={next.min} max={next.max} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="ms-trip-check"><input type="checkbox" checked={other} onChange={(e) => setOther(e.target.checked)} /> Playing a different course</label>
      {other && (
        <>
          <label className="ms-trip-field">Course name
            <input value={course} maxLength={80} onChange={(e) => setCourse(e.target.value)} />
          </label>
          <label className="ms-trip-field">Day {next.day} holes
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              <option value={18}>18 holes</option>
              <option value={9}>9 holes</option>
            </select>
          </label>
          <p>Set each hole's par. Total par {pars.slice(0, count).reduce((a, b) => a + b, 0)}.</p>
          <div className="fs-par-grid">
            {pars.slice(0, count).map((p, i) => (
              <label key={i}>{i + 1}
                <select aria-label={`Hole ${i + 1} par`} value={p} onChange={(e) => setPars((all) => all.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                  {[3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
          </div>
          {given.length > 0 && (
            <>
              <p><strong>Day {next.day} is {count} holes, and all the strokes fall on them.</strong> Day {day} was {holes}. Change them if you like.</p>
              {given.map((t) => (
                <label key={t.id} className="ms-trip-field">{t.team_name} strokes
                  <input inputMode="numeric" maxLength={3} value={strokes[t.id] ?? t.handicap_strokes} onChange={(e) => setStrokes((all) => ({ ...all, [t.id]: e.target.value.replace(/[^\d-]/g, '') }))} />
                </label>
              ))}
            </>
          )}
        </>
      )}
      {error && <p className="ms-score-error" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy} onClick={start}>Start Day {next.day}</button>
    </>
  );
}

export function NextDayLink({ next }) {
  return (
    <>
      <p>{next.status === 'live' ? `Day ${next.day} is on.` : next.status === 'completed' ? `Day ${next.day} is in too.` : `Day ${next.day} is set up${next.date ? ` for ${shortDate(next.date)}` : ''}.`}</p>
      <a className="btn btn-primary" href={next.scorer_url}>Open Day {next.day}</a>
    </>
  );
}
