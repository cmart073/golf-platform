// FL-96: what's typed on the booking form so far, while the site stays open,
// and the event name and color tried on the outings page. In memory only.
import { EMPTY } from './booking.js';

let draft = EMPTY;
export const readBooking = () => draft;
export function keepBooking(form) { draft = form; }
export function carryEvent({ name, color }) { draft = { ...draft, organization: name, color }; }
