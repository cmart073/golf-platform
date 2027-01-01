// FL-14: group codes for golf groups (no account, no email). FL-52: every
// group plan, not only Free, so a paid group can get back in and a Free
// group keeps its code when it moves up.
//
// A Free group gets one random keyword code like "maple-birdie-river-47".
// It is shown to the group once (and kept on their device); only a
// SHA-256 hash is stored on the organization, so the database never holds
// a usable code. Typing the code on /login takes the group back to its
// newest round. Lookups are rate limited and every miss gets the same
// answer, so codes can't be guessed or listed.
import { GROUP_PLAN_IDS } from './_season.js';
import { numbersFor } from './_once.js';

// SQL for "is a group plan"; bind GROUP_PLAN_IDS after the other values.
export const GROUP_PLAN_SQL = `group_plan IN (${GROUP_PLAN_IDS.map(() => '?').join(', ')})`;

// Plain golf and outdoors words, all lower case, no two alike.
export const WORDS = 'acorn alder alpine amber anchor apple arrow aspen autumn badger bamboo banjo barley basin bay beacon bear beech berry birch birdie bison blossom blue bluff bogey bounce brook buckeye bunker butter cabin cactus caddie calm camel canary candle canoe canyon cardinal cargo carrot cedar chalk cherry chip clover cobalt comet compass copper coral cotton cougar cove crane creek cricket crow crystal cypress daisy dawn deer delta desert dew dogwood dolphin dove drive driver dune eagle echo elm ember falcon fairway fawn feather fern field finch fir flag flint forest fox frost garden gecko ginger glacier glen gold goose granite grape grass gravel green grove gull harbor hawk hazel heron hickory hill holly honey hornet iris island ivy jade jasmine juniper kayak kestrel kite koala lake lark laurel lemon lily lime linden links lotus lynx magnet maple marble marsh meadow mesa mint moose moss mountain mulberry nectar nest north nutmeg oak oasis ocean olive orbit orchid osprey otter owl palm panda parrot peach pear pebble pelican pepper petal pine pinecone plum pond poppy prairie pumpkin quail quartz rabbit raven reed ridge river robin rocket rose ruby sage salmon sand sapphire scout shore silver sky slate snow sparrow spruce squirrel star stone summit sun swan tango teal thistle thunder tiger timber topaz trail tulip tundra turtle valley velvet violet walnut wave willow wind wolf wren yarrow zephyr'.split(' ');

function randomInt(max) {
  // Rejection sampling keeps every word equally likely.
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

// Three words and two digits: 225 x 225 x 225 x 90, about a billion codes.
export function makeCode() {
  const w = [0, 1, 2].map(() => WORDS[randomInt(WORDS.length)]);
  const n = String(randomInt(90) + 10);
  return [...w, n].join('-');
}

// FL-102: the first code of a group that started with a phone's own key. It
// follows from that key, so the same phone can be told it again when the
// answer got lost, though only its hash is stored. n: the next try when
// another group has the code.
export async function codeForKey(key, n = 0) {
  const [a, b, c, d] = await numbersFor(key, n);
  return [...[a, b, c].map((x) => WORDS[x % WORDS.length]), String((d % 90) + 10)].join('-');
}

// What people type: any case, spaces or underscores for dashes, extra
// dashes, or the whole thing pasted with spaces around it.
export function normalizeCode(input) {
  return String(input ?? '')
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

// A code has the shape word-word-word-NN with known words.
export function looksLikeCode(code) {
  const parts = code.split('-');
  return parts.length === 4 && /^[0-9]{2}$/.test(parts[3]) && parts.slice(0, 3).every((p) => WORDS.includes(p));
}

export async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fl-group:' + code));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The group a typed code belongs to, or null. Callers limit the tries first.
export async function orgByCode(db, input) {
  const code = normalizeCode(input);
  if (!looksLikeCode(code)) return null;
  try {
    return await db.prepare(`SELECT * FROM organizations WHERE access_code_hash = ? AND ${GROUP_PLAN_SQL}`)
      .bind(await hashCode(code), ...GROUP_PLAN_IDS).first();
  } catch { return null; } // code column not there yet
}

// Gives a group organization a new code (replacing any old one) and returns
// the plain code, or null if the code column isn't there yet (migration
// 0023 not applied), so starting a round never breaks over it.
export async function assignCode(db, orgId) {
  for (let i = 0; i < 3; i++) {
    const code = makeCode();
    try {
      const res = await db.prepare(`UPDATE organizations SET access_code_hash = ? WHERE id = ? AND ${GROUP_PLAN_SQL}`)
        .bind(await hashCode(code), orgId, ...GROUP_PLAN_IDS).run();
      if (res?.meta && res.meta.changes === 0) return null;
      return code;
    } catch (e) {
      const msg = String(e?.message || e);
      if (/no such column|no column named/i.test(msg)) return null;
      if (/UNIQUE/i.test(msg)) continue;
      throw e;
    }
  }
  return null;
}

// FL-52: turns a group's code off (a leaked code on a paid group). The
// group makes a new one from its scorecard when it wants one again.
export async function clearCode(db, orgId) {
  const res = await db.prepare('UPDATE organizations SET access_code_hash = NULL WHERE id = ?').bind(orgId).run();
  return (res?.meta?.changes ?? 1) > 0;
}
