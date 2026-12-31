import React, { useEffect, useState } from 'react';
import { allParsDefault, totalPar, strokeIndexProblems } from '../../../functions/_setup_checks.js';
import { api } from '../../api';
import { useGeolocation } from '../../hooks/useGeolocation';

// Setup step: org + course + event basics in one flowing panel.
// Course picker has three modes shown as inline chips:
//   📍 Near me  → useGeolocation → /courses/search in the area's API → list
//   ⭐ Saved    → org's existing courses
//   ✨ New     → minimal create flow (defaults all pars to 4)

function slugify(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function nextSaturdayISO() {
  const d = new Date();
  const dow = d.getDay(); // 0 Sun … 6 Sat
  const add = (6 - dow + 7) % 7 || 7; // always future Saturday
  d.setDate(d.getDate() + add);
  return d.toISOString().slice(0, 10);
}

function formatDistance(km) {
  if (km == null) return '';
  const mi = km * 0.621371;
  if (mi < 0.1) return 'here';
  if (mi < 10) return `${mi.toFixed(1)} mi`;
  return `${Math.round(mi)} mi`;
}

export default function SetupStep({ data, setData, orgs }) {
  const [courseMode, setCourseMode] = useState(data.courseId ? 'saved' : 'near');
  const [savedCourses, setSavedCourses] = useState([]);
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchedAt, setSearchedAt] = useState(null);
  const [searchRadiusKm, setSearchRadiusKm] = useState(40);
  const [upstreamState, setUpstreamState] = useState(null); // 'ok' | 'unreachable'
  const [manualQuery, setManualQuery] = useState('');
  const [newCourseName, setNewCourseName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reusedNote, setReusedNote] = useState('');
  const [leagues, setLeagues] = useState([]); // FL-51: this org's leagues, if any
  const geo = useGeolocation();

  // Scorecard lookup state for the selected course.
  //   status: idle | looking | found | notfound
  const [lookup, setLookup] = useState({ status: 'idle' });
  const [nameQuery, setNameQuery] = useState('');
  const [nameResults, setNameResults] = useState(null); // null = not searched
  const [nameSearching, setNameSearching] = useState(false);

  // Put one tee's card into the wizard as unsaved edits. They are saved to
  // the course when the organizer taps Next, like any edit they make.
  const applyTee = (res, teeKey) => {
    const tee = (res.tees || []).find((t) => t.key === teeKey) || res.tees?.[0];
    if (!tee) return;
    setData((d) => {
      const n = d.courseHoleCount || d.holes;
      const pars = { ...(d.coursePars || {}) };
      const hcp = {};
      const yards = {};
      for (let h = 1; h <= n; h++) {
        if (tee.pars[h]) pars[h] = tee.pars[h];
        hcp[h] = tee.hcp?.[h] ?? '';
        yards[h] = tee.yards?.[h] ?? null;
      }
      // Keep hole handicaps only when they are a clean 1..n set.
      const cleanHcp = strokeIndexProblems(hcp, n).length ? Object.fromEntries(Object.keys(hcp).map((h) => [h, ''])) : hcp;
      return {
        ...d, coursePars: pars, courseHcp: cleanHcp, courseYards: yards,
        courseMeta: {
          source: res.source, source_id: res.source === 'gca' ? res.match?.source_id : undefined,
          tee_name: tee.tee_name, course_rating: tee.course_rating, slope_rating: tee.slope_rating,
          lat: res.match?.lat, lng: res.match?.lng,
        },
        parsDirty: true, parsConfirmed: true,
      };
    });
    setLookup((l) => ({ ...l, teeKey: tee.key }));
  };

  const runLookup = async (want, courseId) => {
    setLookup({ status: 'looking' });
    try {
      const res = await api.findScorecard(want);
      if (!res.found) { setLookup({ status: 'notfound', configured: res.configured !== false, limited: res.gca_error === 'rate_limited', candidates: res.candidates || [], want }); return; }
      setLookup({ status: 'found', ...res, teeKey: res.default_tee, want });
      applyTee(res, res.default_tee);
    } catch {
      setLookup({ status: 'notfound', configured: true, candidates: [], want });
    }
  };

  // Pick a course and load its hole pars + hole handicaps for review. When
  // the saved card is still the all-par-4 placeholder, look the real card
  // up and fill it in.
  const selectCourse = async (c, { reused = false, hint = {} } = {}) => {
    setReusedNote(reused ? `${c.name} is already saved, so the wizard uses it instead of making a copy.` : '');
    setLookup({ status: 'idle' });
    setData((d) => ({ ...d, courseId: c.id, courseName: c.name, coursePars: null, courseHcp: null, courseYards: null, courseMeta: null, parsConfirmed: false, parsDirty: false }));
    setCourseMode('saved');
    try {
      const res = await api.getCourse(c.id);
      const pars = {}; const hcp = {}; const yards = {};
      res.holes.forEach((h) => { pars[h.hole_number] = h.par; hcp[h.hole_number] = h.hcp_index ?? ''; yards[h.hole_number] = h.yardage ?? null; });
      setData((d) => (d.courseId !== c.id ? d : {
        ...d, coursePars: pars, courseHcp: hcp, courseYards: yards, courseHoleCount: res.holes.length,
        courseSource: res.course.source || null, courseTee: res.course.tee_name || null,
        parsChecked: !!res.course.pars_checked, parsConfirmed: !!res.course.pars_checked,
      }));
      const placeholder = allParsDefault(pars, res.holes.length) && !res.course.pars_checked;
      if (placeholder || hint.source_id) {
        await runLookup({
          name: res.course.name, city: res.course.city || hint.city, state: res.course.state || hint.state,
          lat: res.course.lat ?? hint.lat, lng: res.course.lng ?? hint.lng,
          osm_id: hint.osm_id, source_id: hint.source_id || res.course.source_id,
        }, c.id);
      }
    } catch (e) { setError(e.message); }
  };

  // Search the course database by name (works without location).
  const searchByName = async () => {
    const q = nameQuery.trim();
    if (q.length < 3) return;
    setNameSearching(true); setError('');
    try {
      const res = await api.searchCatalog(q, geo.coords || {});
      setNameResults(res.configured === false ? 'off' : res.error === 'rate_limited' ? 'limit' : (res.results || []));
    } catch (e) { setNameResults([]); }
    finally { setNameSearching(false); }
  };

  const pickCatalog = async (hit) => {
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true); setError('');
    try {
      const c = await api.createCourse(data.orgId, { name: hit.name, city: hit.city, state: hit.state, holes: data.holes === 9 ? 9 : 18 });
      setNameResults(null); setNameQuery('');
      await selectCourse(c, { reused: c.reused, hint: { source_id: hit.source_id, lat: hit.lat, lng: hit.lng } });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const handleNameChange = (val) => setData((d) => ({ ...d, name: val, slug: d.slugEdited ? d.slug : slugify(val) }));
  const ensureDate = () => { if (!data.date) setData((d) => ({ ...d, date: nextSaturdayISO() })); };

  // Load saved courses for the chosen org.
  useEffect(() => {
    if (!data.orgId) { setSavedCourses([]); return; }
    api.getCourses(data.orgId).then((rows) => {
      // Courses are shared across organizations: list this org's first.
      setSavedCourses([...rows.filter((c) => c.org_id === data.orgId), ...rows.filter((c) => c.org_id !== data.orgId)]);
    }).catch(() => setSavedCourses([]));
  }, [data.orgId]);

  // FL-51: a course with leagues can put the new round straight into one.
  useEffect(() => {
    if (!data.orgId) { setLeagues([]); return; }
    api.getSeason(data.orgId, 'all')
      .then((res) => {
        const list = (res.seasons || []).filter((s) => Number(s.picked_only) === 1);
        setLeagues(list);
        // A league picked for another organization doesn't carry over.
        setData((d) => (d.season_id && !list.some((l) => l.id === d.season_id) ? { ...d, season_id: '' } : d));
      })
      .catch(() => setLeagues([]));
  }, [data.orgId]);

  const findNearMe = async (radiusOverrideKm) => {
    setError('');
    const radius = radiusOverrideKm ?? searchRadiusKm;
    const coords = geo.coords || await geo.request();
    if (!coords) { setError(geo.error || 'Could not get your location'); return; }
    setSearching(true);
    setUpstreamState(null);
    try {
      const res = await api.searchCourses({ lat: coords.lat, lng: coords.lng, radiusKm: radius });
      setSearchResults(res.results || []);
      setUpstreamState(res.upstream || 'ok');
      setSearchedAt(new Date());
      if (radiusOverrideKm) setSearchRadiusKm(radiusOverrideKm);
    } catch (e) {
      setError(e.message);
    } finally { setSearching(false); }
  };

  // Manual entry fallback when OSM has poor coverage in the user's area.
  // Creates a blank course with the typed name so the wizard can proceed.
  const useManualName = async () => {
    if (!manualQuery.trim()) return;
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true);
    setError('');
    try {
      const c = await api.createCourse(data.orgId, { name: manualQuery.trim(), holes: data.holes });
      setManualQuery('');
      await selectCourse(c, { reused: c.reused });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const pickOSM = async (osm) => {
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true);
    setError('');
    try {
      const c = await api.createCourse(data.orgId, {
        name: osm.name,
        city: osm.city,
        state: osm.state,
        holes: osm.holes_hint === 9 ? 9 : 18,
        // Pars omitted here: the card is looked up right after.
      });
      await selectCourse(c, { reused: c.reused, hint: { osm_id: osm.osm_id, lat: osm.lat, lng: osm.lng, city: osm.city, state: osm.state } });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const createBlank = async () => {
    if (!newCourseName.trim()) { setError('Course name required'); return; }
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true);
    setError('');
    try {
      const c = await api.createCourse(data.orgId, { name: newCourseName.trim(), holes: data.holes });
      setNewCourseName('');
      await selectCourse(c, { reused: c.reused });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const orgChooserNeeded = orgs.length > 1;

  return (
    <section className="wiz-section">
      <header className="wiz-section-head">
        <h2>Event and course</h2>
      </header>

      {orgChooserNeeded && (
        <div className="wiz-row">
          <label className="wiz-field">
            <span>Organization</span>
            <select value={data.orgId} onChange={(e) => {
              const o = orgs.find((x) => x.id === e.target.value);
              setData((d) => ({ ...d, orgId: o?.id || '', orgName: o?.name || '' }));
            }}>
              <option value="">Choose…</option>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        </div>
      )}

      <div className="wiz-row">
        <label className="wiz-field flex-2">
          <span>Event name</span>
          <input
            value={data.name}
            onChange={(e) => handleNameChange(e.target.value)}
            onFocus={ensureDate}
            placeholder="Spring Scramble 2026"
            autoFocus
          />
        </label>
        <label className="wiz-field">
          <span>Date</span>
          <input type="date" value={data.date} onChange={(e) => setData((d) => ({ ...d, date: e.target.value }))} />
        </label>
        <label className="wiz-field">
          <span>Holes</span>
          <select value={data.holes} onChange={(e) => setData((d) => ({ ...d, holes: parseInt(e.target.value) }))}>
            <option value={9}>9</option>
            <option value={18}>18</option>
          </select>
        </label>
        {leagues.length > 0 && (
          <label className="wiz-field">
            <span>League</span>
            <select value={data.season_id || ''} onChange={(e) => setData((d) => ({ ...d, season_id: e.target.value }))}>
              <option value="">None</option>
              {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="wiz-slug-row">
        <span className="muted">Leaderboard address:</span>
        <code>/o/{orgs.find((o) => o.id === data.orgId)?.slug || 'your-org'}/e/</code>
        <input
          className="wiz-slug-input"
          value={data.slug}
          onChange={(e) => setData((d) => ({ ...d, slug: slugify(e.target.value), slugEdited: true }))}
          placeholder="spring-scramble"
          aria-label="Event web address"
        />
      </div>

      <div className="wiz-course-block">
        <div className="wiz-row wiz-namesearch">
          <label className="wiz-field flex-2">
            <span>Find the course</span>
            <input
              value={nameQuery}
              onChange={(e) => { setNameQuery(e.target.value); if (nameResults) setNameResults(null); }}
              placeholder="Course name, e.g. Kellogg"
              onKeyDown={(e) => e.key === 'Enter' && searchByName()}
              enterKeyHint="search"
            />
          </label>
          <button type="button" className="wiz-cta" onClick={searchByName} disabled={nameSearching || nameQuery.trim().length < 3}>
            {nameSearching ? 'Searching…' : 'Search'}
          </button>
        </div>
        {Array.isArray(nameResults) && (
          nameResults.length ? (
            <div className="wiz-course-list">
              {nameResults.map((c) => (
                <button key={c.source_id} type="button" className="wiz-course-row" onClick={() => pickCatalog(c)} disabled={busy}>
                  <span className="wiz-course-name">{c.name}</span>
                  <span className="wiz-course-meta">{[c.city, c.state].filter(Boolean).join(', ')}</span>
                  <span className="wiz-course-dist">{formatDistance(c.distance_km)}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="wiz-hint">
              No match for “{nameQuery.trim()}”. Check the spelling, or{' '}
              <button type="button" className="wiz-link" onClick={() => { setNewCourseName(nameQuery.trim()); setCourseMode('new'); setNameResults(null); }}>add it by hand</button>.
            </div>
          )
        )}
        {nameResults === 'limit' && (
          <div className="wiz-hint">
            Course name search is used up for today. Use 📍 Near me, or{' '}
            <button type="button" className="wiz-link" onClick={() => { setNewCourseName(nameQuery.trim()); setCourseMode('new'); setNameResults(null); }}>add “{nameQuery.trim()}”</button>
            {' '}and type the pars from the card.
          </div>
        )}
        {nameResults === 'off' && (
          <div className="wiz-hint">
            Name search is not switched on yet. Use 📍 Near me, or{' '}
            <button type="button" className="wiz-link" onClick={() => { setNewCourseName(nameQuery.trim()); setCourseMode('new'); setNameResults(null); }}>add “{nameQuery.trim()}”</button>
            {' '}and the wizard will look for its scorecard.
          </div>
        )}

        <div className="wiz-course-tabs">
          <button type="button" className={`wiz-chip ${courseMode === 'near' ? 'on' : ''}`} onClick={() => setCourseMode('near')}>📍 Near me</button>
          <button type="button" className={`wiz-chip ${courseMode === 'saved' ? 'on' : ''}`} onClick={() => setCourseMode('saved')}>⭐ Saved</button>
          <button type="button" className={`wiz-chip ${courseMode === 'new' ? 'on' : ''}`} onClick={() => setCourseMode('new')}>✨ Add new</button>
          {data.courseName && (
            <span className="wiz-course-pill">✓ {data.courseName}</span>
          )}
        </div>

        {courseMode === 'near' && (
          <div className="wiz-course-pane">
            {!geo.coords && (
              <button type="button" className="wiz-cta" onClick={() => findNearMe()} disabled={geo.status === 'requesting'}>
                {geo.status === 'requesting' ? 'Locating…' : '📍 Find courses near me'}
              </button>
            )}
            {geo.status === 'denied' && (
              <div className="wiz-hint warn">{geo.error || 'Location denied. Switch to Saved or Add new.'}</div>
            )}
            {geo.coords && (
              <>
                <div className="wiz-hint">
                  Within {Math.round(searchRadiusKm * 0.621371)} mi of you · {searching ? 'searching…' : (searchedAt ? `${searchResults.length} found` : '')}
                  {' '}
                  <button type="button" className="wiz-link" onClick={() => findNearMe()}>↻ refresh</button>
                </div>

                {upstreamState === 'unreachable' && (
                  <div className="wiz-hint warn">
                    Couldn't reach the OSM service. <button type="button" className="wiz-link" onClick={() => findNearMe()}>Retry</button>
                    {' '}or use ✨ Add new below.
                  </div>
                )}

                <div className="wiz-course-list">
                  {searchResults.map((c) => (
                    <button key={c.osm_id} type="button" className="wiz-course-row" onClick={() => pickOSM(c)} disabled={busy}>
                      <span className="wiz-course-name">{c.name}</span>
                      <span className="wiz-course-meta">{[c.city, c.state].filter(Boolean).join(', ')}</span>
                      <span className="wiz-course-dist">{formatDistance(c.distance_km)}</span>
                    </button>
                  ))}
                </div>

                {!searching && searchResults.length === 0 && searchedAt && upstreamState !== 'unreachable' && (
                  <>
                    <div className="wiz-hint">
                      Nothing tagged in OpenStreetMap within {Math.round(searchRadiusKm * 0.621371)} mi.
                      {searchRadiusKm < 80 && (
                        <> Try a <button type="button" className="wiz-link" onClick={() => findNearMe(80)}>50 mi search</button>.</>
                      )}
                    </div>
                    <div className="wiz-row" style={{ marginTop: '0.5rem' }}>
                      <label className="wiz-field flex-2">
                        <span>Or type the course name</span>
                        <input
                          value={manualQuery}
                          onChange={(e) => setManualQuery(e.target.value)}
                          placeholder="Pebble Beach Golf Links"
                          onKeyDown={(e) => e.key === 'Enter' && useManualName()}
                        />
                      </label>
                      <button type="button" className="wiz-cta" onClick={useManualName} disabled={busy || !manualQuery.trim()}>
                        {busy ? 'Adding…' : 'Add'}
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {courseMode === 'saved' && (
          <div className="wiz-course-pane">
            {!data.orgId ? <div className="wiz-hint">Pick an organization first.</div>
            : savedCourses.length === 0 ? (data.courseId ? null : <div className="wiz-hint">No saved courses yet. Search by name above, or try 📍 Near me.</div>)
            : (
              <div className="wiz-course-list">
                {savedCourses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`wiz-course-row ${data.courseId === c.id ? 'on' : ''}`}
                    onClick={() => selectCourse(c)}
                  >
                    <span className="wiz-course-name">{c.name}</span>
                    <span className="wiz-course-meta">{[c.city, c.state].filter(Boolean).join(', ') || '—'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {courseMode === 'new' && (
          <div className="wiz-course-pane">
            <div className="wiz-row">
              <label className="wiz-field flex-2">
                <span>Course name</span>
                <input value={newCourseName} onChange={(e) => setNewCourseName(e.target.value)} placeholder="Pine Valley GC" onKeyDown={(e) => e.key === 'Enter' && createBlank()} />
              </label>
              <button type="button" className="wiz-cta" onClick={createBlank} disabled={busy}>
                {busy ? 'Creating…' : 'Add'}
              </button>
            </div>
            <div className="wiz-hint">You set the pars on the next part of this screen.</div>
          </div>
        )}
      </div>

      {reusedNote && <div className="wiz-hint">{reusedNote}</div>}
      {data.courseId && <CourseCard data={data} setData={setData} lookup={lookup} applyTee={applyTee} runLookup={runLookup} />}

      {error && <div className="wiz-hint warn">{error}</div>}
    </section>
  );
}


// Scorecard review: pars and hole handicaps for the holes this event uses.
// Changes are saved to the course when the organizer moves to the next step.
function CourseCard({ data, setData, lookup, applyTee, runLookup }) {
  if (!data.coursePars) return <div className="wiz-hint">Loading the scorecard…</div>;
  if (lookup.status === 'looking') return <div className="wiz-hint wiz-looking">Finding the scorecard for {data.courseName}…</div>;
  const holes = data.holes;
  const list = Array.from({ length: holes }, (_, i) => i + 1);
  const defaults = allParsDefault(data.coursePars, holes);
  const idxProblems = strokeIndexProblems(data.courseHcp, holes);
  const setPar = (h, v) => setData((d) => ({ ...d, coursePars: { ...d.coursePars, [h]: v }, parsDirty: true, parsConfirmed: true }));
  const setIdx = (h, v) => setData((d) => ({ ...d, courseHcp: { ...d.courseHcp, [h]: v === '' ? '' : Number(v) }, parsDirty: true }));
  const yards = data.courseYards || {};
  const hasYards = list.some((h) => yards[h]);
  const out = list.filter((h) => h <= 9);
  const back = list.filter((h) => h > 9);

  const half = (hs, label) => (
    <div className="wiz-card-half">
      <div className="wiz-card-grid" style={{ gridTemplateColumns: `4.2rem repeat(${hs.length}, minmax(2.4rem, 1fr)) 3rem` }}>
        <div className="wiz-card-label">Hole</div>
        {hs.map((h) => <div key={h} className="wiz-card-hole">{h}</div>)}
        <div className="wiz-card-total">{label}</div>

        <div className="wiz-card-label">Par</div>
        {hs.map((h) => (
          <select key={h} className="wiz-card-input" value={data.coursePars[h] ?? 4} onChange={(e) => setPar(h, Number(e.target.value))} aria-label={`Hole ${h} par`}>
            {[3, 4, 5, 6].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        ))}
        <div className="wiz-card-total">{hs.reduce((t, h) => t + (Number(data.coursePars[h]) || 0), 0)}</div>

        <div className="wiz-card-label" title="Hole handicap (1 = hardest). Optional.">Hcp</div>
        {hs.map((h) => (
          <input key={h} className="wiz-card-input" inputMode="numeric" value={data.courseHcp?.[h] ?? ''} onChange={(e) => setIdx(h, e.target.value.replace(/\D/g, '').slice(0, 2))} aria-label={`Hole ${h} handicap`} placeholder="–" />
        ))}
        <div />
        {hasYards && <div className="wiz-card-label">Yds</div>}
        {hasYards && hs.map((h) => <div key={h} className="wiz-card-yds">{yards[h] || '–'}</div>)}
        {hasYards && <div className="wiz-card-total">{hs.reduce((t, h) => t + (Number(yards[h]) || 0), 0) || ''}</div>}
      </div>
    </div>
  );

  return (
    <div className="wiz-scorecard">
      <div className="wiz-scorecard-head">
        <strong>Scorecard: {data.courseName}</strong>
        <span className="muted">Total par {totalPar(data.coursePars, holes)}</span>
      </div>
      <ScorecardSource data={data} lookup={lookup} applyTee={applyTee} runLookup={runLookup} />
      <div className="wiz-scorecard-scroll">
        {half(out, holes === 9 ? 'Tot' : 'Out')}
        {back.length > 0 && half(back, 'In')}
      </div>
      <div className="wiz-hint">Hcp is the hole handicap from the card (1 = hardest). It is optional now and used for net scoring later.</div>
      {idxProblems.map((p) => <div key={p} className="wiz-hint warn">{p}</div>)}
      {defaults && lookup.status !== 'found' && (
        <label className="wiz-confirm">
          <input type="checkbox" checked={!!data.parsConfirmed} onChange={(e) => setData((d) => ({ ...d, parsConfirmed: e.target.checked }))} />
          Every hole shows par 4. Check this box only if the course really is all par 4s.
        </label>
      )}
    </div>
  );
}

// Where the card came from, the tee picker, and what to do when the card
// was not found.
function ScorecardSource({ data, lookup, applyTee, runLookup }) {
  if (lookup.status === 'found') {
    const tee = lookup.tees.find((t) => t.key === lookup.teeKey) || lookup.tees[0];
    const from = lookup.source === 'gca' ? 'the course database' : 'OpenStreetMap';
    return (
      <div className="wiz-source ok">
        <div>
          ✓ Filled in from {from}{lookup.match?.name && lookup.match.name !== data.courseName ? ` (${lookup.match.name})` : ''}.
          {' '}Tap any box to fix it.
        </div>
        {lookup.tees.length > 1 && (
          <label className="wiz-tee">
            <span>Tees</span>
            <select value={lookup.teeKey} onChange={(e) => applyTee(lookup, e.target.value)}>
              {lookup.tees.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.tee_name}{t.gender === 'female' ? ' (women)' : ''}{t.total_yards ? ` · ${t.total_yards.toLocaleString()} yds` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {tee && (tee.course_rating || tee.slope_rating) && (
          <div className="muted">Rating {tee.course_rating ?? '–'} · Slope {tee.slope_rating ?? '–'}</div>
        )}
      </div>
    );
  }
  if (lookup.status === 'notfound') {
    const cands = (lookup.candidates || []).slice(0, 4);
    return (
      <div className="wiz-source">
        {cands.length > 0 ? (
          <>
            <div>Which one is it?</div>
            <div className="wiz-cand">
              {cands.map((c) => (
                <button key={c.source_id} type="button" className="wiz-chip" onClick={() => runLookup({ ...lookup.want, source_id: c.source_id }, data.courseId)}>
                  {c.name}{c.city ? `, ${c.city}` : ''}{c.state ? ` ${c.state}` : ''}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div>{lookup.limited ? 'Scorecard lookups are used up for today.' : 'We could not find this scorecard.'} Enter the pars from the card.</div>
        )}
      </div>
    );
  }
  if (data.courseSource && data.courseTee) return <div className="wiz-hint">Scorecard: {data.courseTee} tees.</div>;
  return null;
}
