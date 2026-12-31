import React from 'react';
import { api } from '../../api';

/* ── Hole pars + tee assignments (FL-11 move) ── */
export default function HoleSetupCard({ eventId, event, holes, totalPar, onUpdate, showToast, askFirst }) {
  const handleSaveTee = async (holeNumber, tee) => {
    try {
      await api.updateHoleTee(eventId, holeNumber, tee);
      showToast(`Hole ${holeNumber} → ${tee || 'no tee'}`);
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  // askFirst: during play, say what a new par does before it's changed (FL-100).
  const handleSaveHole = async (holeNumber, patch) => {
    if (askFirst && !(await askFirst(holeNumber, patch))) return;
    try {
      await api.patchEventHoles(eventId, [{ hole_number: holeNumber, ...patch }]);
      showToast(patch.par !== undefined ? `Hole ${holeNumber} is now par ${patch.par}` : `Hole ${holeNumber} saved`);
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2 style={{ fontSize: '1rem' }}>Hole Setup <span style={{ fontWeight: 400, color: 'var(--slate-500)', fontSize: '0.85rem' }}>· par {totalPar}</span></h2>
      {holes.every(h => h.par === 4) && (
        <div className="wiz-hint warn" style={{ marginBottom: '0.6rem' }}>Every hole shows par 4. Check the scorecard and fix the pars here.</div>
      )}
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
        {holes.map(h => {
          const teeColors = { red: '#dc2626', white: '#e2e8f0', blue: '#1d4ed8' };
          const teeTextColors = { red: '#fff', white: '#1e293b', blue: '#fff' };
          return (
            <div key={h.hole_number} style={{
              border: '1px solid var(--slate-200)', borderRadius: 8,
              padding: '0.35rem 0.5rem', textAlign: 'center', minWidth: 52,
              background: h.tee ? teeColors[h.tee] : 'var(--slate-50)',
              color: h.tee ? teeTextColors[h.tee] : 'var(--slate-700)',
              transition: 'background 0.15s',
            }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 700, letterSpacing: '0.05em', opacity: 0.8 }}>
                H{h.hole_number}
              </div>
              {event.status === 'completed' ? (
                <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{h.par}</div>
              ) : (
                <select
                  value={h.par}
                  onChange={e => handleSaveHole(h.hole_number, { par: Number(e.target.value) })}
                  title={`Hole ${h.hole_number} par`}
                  aria-label={`Hole ${h.hole_number} par`}
                  style={{ fontWeight: 700, fontSize: '0.95rem', width: '100%', textAlign: 'center', background: 'transparent', color: 'inherit', border: 0, cursor: 'pointer', padding: 0 }}
                >
                  {[3, 4, 5, 6].map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              )}
              {h.hcp_index != null && <div style={{ fontSize: '0.6rem', opacity: 0.75 }}>hcp {h.hcp_index}</div>}
              <select
                value={h.tee || ''}
                onChange={e => handleSaveTee(h.hole_number, e.target.value || null)}
                title={`Hole ${h.hole_number} tee`}
                style={{
                  fontSize: '0.6rem', marginTop: '0.2rem', width: '100%',
                  background: 'transparent',
                  color: h.tee ? teeTextColors[h.tee] : 'var(--slate-500)',
                  border: h.tee ? '1px solid rgba(255,255,255,0.4)' : '1px solid var(--slate-300)',
                  borderRadius: 4, padding: '1px 2px', cursor: 'pointer',
                }}
                onClick={e => e.stopPropagation()}
              >
                <option value="">— tee</option>
                <option value="red">Red</option>
                <option value="white">White</option>
                <option value="blue">Blue</option>
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}
