import React, { useEffect, useState } from 'react';
import { allParsDefault, totalPar, strokeIndexProblems } from '../../../functions/_setup_checks.js';
import { api } from '../../api';
import { useGeolocation } from '../../hooks/useGeolocation';

// Setup step: org + course + event basics in one flowing panel.
// Course picker has three modes shown as inline chips:
//   📍 Near me  → useGeolocation → /api/admin/courses/search → list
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
  const geo = useGeolocation();

  // Pick a course and load its hole pars + hole handicaps for review.
  const selectCourse = async (c, { reused = false } = {}) => {
    setReusedNote(reused ? `${c.name} is already saved, so the wizard uses it instead of making a copy.` : '');
    setData((d) => ({ ...d, courseId: c.id, courseName: c.name, coursePars: null, courseHcp: null, parsConfirmed: false, parsDirty: false }));
    setCourseMode('saved');
    try {
      const res = await api.getCourse(c.id);
      const pars = {}; const hcp = {};
      res.holes.forEach((h) => { pars[h.hole_number] = h.par; hcp[h.hole_number] = h.hcp_index ?? ''; });
      setData((d) => (d.courseId !== c.id ? d : {
        ...d, coursePars: pars, courseHcp: hcp, courseHoleCount: res.holes.length,
        parsChecked: !!res.course.pars_checked, parsConfirmed: !!res.course.pars_checked,
      }));
    } catch (e) { setError(e.message); }
  };

  const handleNameChange = (val) => setData((d) => ({ ...d, name: val, slug: d.slugEdited ? d.slug : slugify(val) }));
  const ensureDate = () => { if (!data.date) setData((d) => ({ ...d, date: nextSaturdayISO() })); };

  // Load saved courses for the chosen org.
  useEffect(() => {
    if (!data.orgId) { setSavedCourses([]); return; }
    api.getCourses(data.orgId).then((rows) => {
      // Endpoint returns courses for ALL orgs; keep just this org's.
      setSavedCourses(rows.filter((c) => c.org_id === data.orgId));
    }).catch(() => setSavedCourses([]));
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
        // Pars omitted: the server defaults them to 4 and the course card
        // below asks the organizer to check them.
      });
      await selectCourse(c, { reused: c.reused });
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
            : savedCourses.length === 0 ? <div className="wiz-hint">No saved courses yet — try 📍 Near me or ✨ Add new.</div>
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
      {data.courseId && <CourseCard data={data} setData={setData} />}

      {error && <div className="wiz-hint warn">{error}</div>}
    </section>
  );
}


// Scorecard review: pars and hole handicaps for the holes this event uses.
// Changes are saved to the course when the organizer moves to the next step.
function CourseCard({ data, setData }) {
  if (!data.coursePars) return <div className="wiz-hint">Loading the scorecard…</div>;
  const holes = data.holes;
  const list = Array.from({ length: holes }, (_, i) => i + 1);
  const defaults = allParsDefault(data.coursePars, holes);
  const idxProblems = strokeIndexProblems(data.courseHcp, holes);
  const setPar = (h, v) => setData((d) => ({ ...d, coursePars: { ...d.coursePars, [h]: v }, parsDirty: true, parsConfirmed: true }));
  const setIdx = (h, v) => setData((d) => ({ ...d, courseHcp: { ...d.courseHcp, [h]: v === '' ? '' : Number(v) }, parsDirty: true }));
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
      </div>
    </div>
  );

  return (
    <div className="wiz-scorecard">
      <div className="wiz-scorecard-head">
        <strong>Scorecard: {data.courseName}</strong>
        <span className="muted">Total par {totalPar(data.coursePars, holes)}</span>
      </div>
      <div className="wiz-scorecard-scroll">
        {half(out, holes === 9 ? 'Tot' : 'Out')}
        {back.length > 0 && half(back, 'In')}
      </div>
      <div className="wiz-hint">Hcp is the hole handicap from the card (1 = hardest). It is optional now and used for net scoring later.</div>
      {idxProblems.map((p) => <div key={p} className="wiz-hint warn">{p}</div>)}
      {defaults && (
        <label className="wiz-confirm">
          <input type="checkbox" checked={!!data.parsConfirmed} onChange={(e) => setData((d) => ({ ...d, parsConfirmed: e.target.checked }))} />
          Every hole shows par 4. Check this box only if the course really is all par 4s.
        </label>
      )}
    </div>
  );
}
