// FL-103: the course, in one box. What's typed looks through the saved
// courses at once; a press looks in the course database.
import React, { useEffect } from 'react';
import { List, Row } from '../eventpage/ui.jsx';
import Pars from './Pars.jsx';
import { allParsDefault, totalPar } from '../../functions/_setup_checks.js';

const where = (c) => [c.city, c.state].filter(Boolean).join(', ') || undefined;
const miles = (km) => (km == null ? undefined : `${km * 0.621371 < 10 ? (km * 0.621371).toFixed(1) : Math.round(km * 0.621371)} mi`);

export default function CoursePick({ data, setData, course: c, error, open, setOpen }) {
  const typed = c.nameQuery.trim();
  const near = c.courseMode === 'near' && c.searchedAt;

  const looking = !data.coursePars || c.lookup.status === 'looking';
  const lost = !data.coursePars && !!c.error; // the scorecard didn't come
  const guess = !!data.coursePars && allParsDefault(data.coursePars, data.holes) && !data.parsConfirmed;
  // Typing the pars in: they stay open after the first one is changed.
  useEffect(() => { if (data.courseId && !looking && guess) setOpen(true); }, [data.courseId, looking, guess]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data.courseId) {
    const change = () => { c.dropCourse(); setOpen(false); };
    return (
      <>
        <div className="gh-label">Course</div>
        <List><Row title={data.courseName} end="Change" onClick={change} aria-label={`Course: ${data.courseName}. Change it`} /></List>
        <div className={`gh-now${guess || error || lost ? ' ne-check' : ' live'}`}>
          {lost ? <><b>The scorecard didn't come through</b><p>{c.error}</p><button type="button" className="gh-text" onClick={c.again}>Try again</button></>
            : looking ? <><b>Finding the scorecard</b><p>One moment.</p></>
            : guess ? <><b>We don't have the pars for this course</b><p>Type them in from the paper card, so the scores are right.</p></>
              : <><b>Par {totalPar(data.coursePars, data.holes)}, {data.holes} holes</b><p>Check it against the paper card.</p></>}
          {!looking && !guess && <button type="button" className="gh-text" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the pars' : 'See the pars'}</button>}
        </div>
        {error && !lost && <p className="ev-err" role="alert">{error}</p>}
        {!looking && (open || guess) && <Pars data={data} setData={setData} course={c} />}
      </>
    );
  }

  const low = typed.toLowerCase();
  const saved = c.savedCourses.filter((x) => (low ? x.name.toLowerCase().includes(low) : x.org_id === data.orgId)).slice(0, low ? 8 : 4);
  const byHand = () => c.addByHand(typed);
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); c.searchByName(); }}>
        <label className={`ev-field${error ? ' bad' : ''}`}>Course
          <input id="ne-course" value={c.nameQuery} placeholder="Start typing the name" autoComplete="off" enterKeyHint="search" aria-invalid={!!error}
            onChange={(e) => { c.setNameQuery(e.target.value); c.setNameResults(null); if (near) c.setCourseMode('saved'); }} />
        </label>
      </form>
      {error && <p className="ev-err" role="alert">{error}</p>}
      <List>
        {near ? c.searchResults.map((x) => <Row key={x.osm_id} title={x.name} note={[where(x), miles(x.distance_km)].filter(Boolean).join(' · ')} disabled={c.busy} onClick={() => c.pickOSM(x)} />)
          : Array.isArray(c.nameResults) ? c.nameResults.map((x) => <Row key={x.source_id} title={x.name} note={[where(x), miles(x.distance_km)].filter(Boolean).join(' · ')} disabled={c.busy} onClick={() => c.pickCatalog(x)} />)
            : saved.map((x) => <Row key={x.id} title={x.name} note={where(x)} onClick={() => c.selectCourse(x)} />)}
        {typed.length > 2 && !c.nameResults && <Row title={c.nameSearching ? 'Looking…' : `Look for "${typed}" everywhere`} disabled={c.nameSearching} onClick={c.searchByName} />}
        {typed.length > 1 && <Row title={c.busy ? 'Adding it…' : `Add "${typed}" myself`} note="You type the pars from the card" disabled={c.busy} onClick={byHand} />}
        {!typed && !near && <Row title={c.searching || c.geo.status === 'requesting' ? 'Looking near you…' : 'Courses near me'} note="Asks where you are, once" disabled={c.searching} onClick={() => { c.setCourseMode('near'); c.findNearMe(); }} />}
      </List>
      {near && !c.searching && !c.searchResults.length && <p className="ev-soft">{c.upstreamState === 'unreachable' ? "The map didn't answer. Type the name instead." : 'No course found near you. Type the name instead.'}
        {c.upstreamState !== 'unreachable' && c.searchRadiusKm < 80 && <> <button type="button" className="gh-text" onClick={() => c.findNearMe(80)}>Look 50 miles around</button></>}</p>}
      {Array.isArray(c.nameResults) && !c.nameResults.length && <p className="ev-soft">No course by that name. Check the spelling, or add it yourself.</p>}
      {c.nameResults === 'limit' && <p className="ev-soft">The search is used up for today. Add the course yourself.</p>}
      {c.nameResults === 'off' && <p className="ev-soft">The search isn't available. Add the course yourself.</p>}
      {c.error && <p className="ev-err" role="alert">{c.error}</p>}
    </>
  );
}
