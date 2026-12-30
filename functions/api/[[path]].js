// An API address that doesn't exist, the old /api/admin ones included (FL-91).
import { apiNotFound } from '../_not_found.js';

export const onRequest = () => apiNotFound();
