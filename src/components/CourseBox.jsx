// FL-94: one box for the course. Typing looks through the saved courses (our
// own list, FL-72); picking one brings its pars. No match keeps the name.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';

export default function CourseBox({ value, onType, picked, onPick }) {
  const [found, setFound] = useState(null); // { q, list } for the last answer
  const latest = useRef('');
  const q = value.trim();
  latest.current = q;
  const wait = useRef(0);
  const look = async () => {
    clearTimeout(wait.current);
    let list = null;
    try { list = (await api.findSavedCourses(q)).courses || []; } catch { /* no answer: the name still counts */ }
    if (latest.current === q) setFound(list && { q, list });
  };
  useEffect(() => {
    if (picked || q.length < 3) { setFound(null); return undefined; }
    wait.current = setTimeout(look, 350);
    return () => clearTimeout(wait.current);
  }, [q, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  // Enter (Go on a phone's keyboard) looks for the course. It never starts
  // the round from here.
  const onKey = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!picked && q.length >= 3 && found?.q !== q) look();
  };
  const list = !picked && found?.q === q ? found.list : null;
  return (
    <div className="s-f">
      <label htmlFor="course">Course <i>(optional)</i></label>
      <input id="course" value={value} onChange={(e) => onType(e.target.value)} onKeyDown={onKey} maxLength={80} autoComplete="off" enterKeyHint="search" placeholder="Start typing the name" aria-describedby="course-note" />
      {list?.length > 0 && (
        <ul className="s-hits">
          {list.map((c) => (
            <li key={c.id}><button type="button" onClick={() => onPick(c)}>
              <b>{c.name}</b>
              <small>{[c.city, c.state].filter(Boolean).join(', ')}{c.city || c.state ? '. ' : ''}Par {c.par}, {c.holes} holes</small>
            </button></li>
          ))}
        </ul>
      )}
      <small id="course-note" role="status">
        {picked ? <>Got it: par {picked.par}, {picked.holes} holes. <button type="button" className="s-t" onClick={() => onPick(null)}>Not this course</button></>
          : list?.length ? 'Pick yours and its pars come with it.'
          : list ? 'Not on our list. We\u2019ll keep the name and use the card below.'
          : 'If it\u2019s on our list, its pars come with it.'}
      </small>
    </div>
  );
}
