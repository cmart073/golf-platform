// A crash in the owner's own browser. Same handling as a visitor's report;
// the public address doesn't answer on the owner's host (FL-91).
export { onRequestPost } from '../../api/public/client-error.js';
