// What's typed on the start form so far, while the site stays open: a look at
// the Terms and back keeps it. In memory only, never stored on the phone.
import { BLANK } from './startCheck.js';

let draft = null;
export function keepDraft(form) { draft = form; }

// FL-95: names typed on the home page's practice hole come along. They were
// typed last, so they count over names from an earlier look at the form.
let carried = [];
export function carryNames(names) { carried = names.map((n) => String(n || '').trim()); }

export function readDraft() {
  if (carried.some(Boolean)) {
    const form = draft || BLANK;
    draft = { ...form, players: form.players.map((p, i) => carried[i] || p) };
    carried = [];
  }
  return draft;
}
