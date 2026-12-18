import React, { useState } from 'react';
import { icsFor, cleanTime } from '../../functions/_dayof.js';
import AgreeLine from './AgreeLine.jsx';

/* FL-22 "Before you tee off": shown on a team or scorer link while the
   round is a draft. The calendar file is made on this phone; nothing is
   sent anywhere. Text from the server is rendered as React text only. */
export default function DayOfCard({ eventName, dayOf, peopleLabel = 'Playing', onHide, timeEditor = null }) {
  const [calMsg, setCalMsg] = useState('');
  if (!dayOf) return null;
  const when = [dayOf.date_label, dayOf.time_label].filter(Boolean).join(', ');

  const addToCalendar = () => {
    const ics = icsFor({
      name: eventName, course: dayOf.course, date: dayOf.date, time: dayOf.time,
      holes: dayOf.holes, url: window.location.href.split('#')[0],
    });
    if (!ics) { setCalMsg('No date set for this round yet.'); return; }
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'tee-time.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const showRules = () => {
    const el = document.querySelector('.event-rules');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <section className="card dayof-card" aria-label="Before you tee off">
      <h2 className="dayof-title">Before you tee off</h2>
      <dl className="dayof-list">
        <div><dt>When</dt><dd>{when || 'Date not set yet'}</dd></div>
        {dayOf.course && <div><dt>Course</dt><dd>{dayOf.course}</dd></div>}
        <div><dt>Start</dt><dd>{dayOf.start_label}</dd></div>
        {dayOf.people && dayOf.people.length > 0 && (
          <div><dt>{peopleLabel}</dt><dd>{dayOf.people.join(', ')}</dd></div>
        )}
      </dl>
      {timeEditor}
      <div className="dayof-actions">
        {dayOf.date && <button type="button" className="btn btn-primary btn-sm" onClick={addToCalendar}>Add to calendar</button>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={showRules}>Read the rules</button>
        {onHide && <button type="button" className="btn btn-secondary btn-sm" onClick={onHide}>Show my scorecard</button>}
      </div>
      {calMsg && <div className="dayof-note" role="status">{calMsg}</div>}
      <AgreeLine className="muted dayof-agree" />
    </section>
  );
}

/* Tee time box for the group scorer (draft rounds only). */
export function TeeTimeEditor({ value, onSave }) {
  const [t, setT] = useState(value || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const save = async () => {
    const clean = cleanTime(t);
    if (clean === undefined) { setMsg('Use a time like 08:10.'); return; }
    setBusy(true); setMsg('');
    try { await onSave(clean); setMsg(clean ? 'Tee time saved.' : 'Tee time cleared.'); }
    catch (e) { setMsg(e.message || 'Could not save.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="dayof-time">
      <label htmlFor="dayof-time-input">Tee time</label>
      <input id="dayof-time-input" type="time" value={t} onChange={(e) => setT(e.target.value)} />
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={save}>Save</button>
      {msg && <span className="dayof-note" role="status">{msg}</span>}
    </div>
  );
}
