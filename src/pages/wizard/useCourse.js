// Picking the course for a new event: saved courses, a search by name, near
// me, or typed by hand, and its scorecard. The owner's step-by-step setup and
// the customer's three questions (FL-103) both use it.
import { useEffect, useRef, useState } from 'react';
import { allParsDefault, strokeIndexProblems } from '../../../functions/_setup_checks.js';
import { api } from '../../api';
import { useGeolocation } from '../../hooks/useGeolocation';

const words = (e) => (e.fromServer ? e.message : 'No signal. Try again in a moment.');

export function useCourse({ data, setData }) {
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

  // An answer for a course that isn't picked any more is dropped.
  const turn = useRef(0);
  const dropCourse = () => {
    turn.current += 1; setLookup({ status: 'idle' }); setNameQuery(''); setNameResults(null); setReusedNote(''); setError('');
    setData((d) => ({ ...d, courseId: '', courseName: '', coursePars: null, courseHcp: null, courseYards: null, courseMeta: null, courseHoleCount: null, parsConfirmed: false, parsDirty: false, parsChecked: false }));
  };
  const runLookup = async (want) => {
    const mine = ++turn.current;
    setLookup({ status: 'looking' });
    try {
      const res = await api.findScorecard(want);
      if (mine !== turn.current) return;
      if (!res.found) { setLookup({ status: 'notfound', configured: res.configured !== false, limited: res.gca_error === 'rate_limited', candidates: res.candidates || [], want }); return; }
      setLookup({ status: 'found', ...res, teeKey: res.default_tee, want });
      applyTee(res, res.default_tee);
    } catch {
      if (mine === turn.current) setLookup({ status: 'notfound', configured: true, candidates: [], want });
    }
  };

  // Pick a course and load its hole pars + hole handicaps for review. When
  // the saved card is still the all-par-4 placeholder, look the real card
  // up and fill it in.
  const selectCourse = async (c, { reused = false, hint = {} } = {}) => {
    setReusedNote(reused ? `${c.name} is already saved, so the wizard uses it instead of making a copy.` : '');
    const mine = ++turn.current;
    setLookup({ status: 'idle' }); setError('');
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
      if (mine === turn.current && (placeholder || hint.source_id)) {
        await runLookup({
          name: res.course.name, city: res.course.city || hint.city, state: res.course.state || hint.state,
          lat: res.course.lat ?? hint.lat, lng: res.course.lng ?? hint.lng,
          osm_id: hint.osm_id, source_id: hint.source_id || res.course.source_id,
        });
      }
    } catch (e) { if (mine === turn.current) setError(words(e)); }
  };
  // Picked, but its scorecard never came: no signal, or a reload in between.
  // It is asked for again by itself when the signal is back.
  const missing = !!data.courseId && !data.coursePars;
  const again = () => selectCourse({ id: data.courseId, name: data.courseName });
  useEffect(() => { if (missing) again(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!missing) return undefined;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [missing, data.courseId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search the course database by name (works without location).
  const searchByName = async () => {
    const q = nameQuery.trim();
    if (q.length < 3) return;
    setNameSearching(true); setError('');
    try {
      const res = await api.searchCatalog(q, geo.coords || {});
      setNameResults(res.configured === false ? 'off' : res.error === 'rate_limited' ? 'limit' : (res.results || []));
    } catch (e) { setError(words(e)); }
    finally { setNameSearching(false); }
  };

  const pickCatalog = async (hit) => {
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true); setError('');
    try {
      const c = await api.createCourse(data.orgId, { name: hit.name, city: hit.city, state: hit.state, holes: data.holes === 9 ? 9 : 18 });
      setNameResults(null); setNameQuery('');
      await selectCourse(c, { reused: c.reused, hint: { source_id: hit.source_id, lat: hit.lat, lng: hit.lng } });
    } catch (e) { setError(words(e)); }
    finally { setBusy(false); }
  };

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
      setError(words(e));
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
    } catch (e) { setError(words(e)); }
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
    } catch (e) { setError(words(e)); }
    finally { setBusy(false); }
  };

  const createBlank = () => addByHand(newCourseName);
  const addByHand = async (name) => {
    if (!name.trim()) { setError('Course name required'); return; }
    if (!data.orgId) { setError('Pick an organization first'); return; }
    setBusy(true);
    setError('');
    try {
      const c = await api.createCourse(data.orgId, { name: name.trim(), holes: data.holes });
      setNewCourseName('');
      await selectCourse(c, { reused: c.reused });
    } catch (e) { setError(words(e)); }
    finally { setBusy(false); }
  };

  return {
    courseMode, setCourseMode, savedCourses, searchResults, searching, searchedAt, searchRadiusKm, upstreamState,
    manualQuery, setManualQuery, newCourseName, setNewCourseName, busy, error, setError, reusedNote, leagues, geo,
    lookup, nameQuery, setNameQuery, nameResults, setNameResults, nameSearching,
    applyTee, runLookup, selectCourse, searchByName, pickCatalog, findNearMe, useManualName, pickOSM, createBlank, addByHand, dropCourse, again,
  };
}
