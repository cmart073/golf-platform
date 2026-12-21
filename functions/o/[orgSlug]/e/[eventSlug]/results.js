// FL-66: the public results page with a link preview for this round.
import { withOg } from '../../../../_og.js';

export const onRequestGet = (context) => withOg(context, { results: true });
