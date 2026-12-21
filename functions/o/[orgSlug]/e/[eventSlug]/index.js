// FL-66: the public leaderboard page (the React app's index.html) with a
// link preview for this round. HTML only; the API is untouched.
import { withOg } from '../../../../_og.js';

export const onRequestGet = (context) => withOg(context);
