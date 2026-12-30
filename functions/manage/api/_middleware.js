import { needAccess } from '../../_area_gate.js';

export const onRequest = needAccess('manage');
