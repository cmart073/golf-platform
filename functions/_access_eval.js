// Cloudflare Access "External Evaluation" for organizer sign-in (FL-55b).
//
// The Access policy "Organizers" on the fairwayslive.com app has, besides
// its listed emails, an External Evaluation rule that points at
//   https://fairwayslive.com/api/access/evaluate  (Evaluate URL)
//   https://fairwayslive.com/api/access/keys      (Keys URL)
// After someone signs in with the one-time PIN, Access POSTs a token signed
// by the team key to the Evaluate URL. We verify it, look the email up in
// D1 and answer with a token signed by our own key, carrying
// { success, nonce }. So anyone Approve adds to org_members can sign in at
// once, and anyone removed loses access at their next sign-in, with no
// hand step in the Cloudflare dashboard and no API token in the site.
//
// The signing key pair is made on first use and kept in D1
// (access_eval_keys). Only the public half is ever served.

const TABLE_SQL = `CREATE TABLE IF NOT EXISTS access_eval_keys (
  id TEXT PRIMARY KEY,
  private_jwk TEXT NOT NULL,
  public_jwk TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;
const KEY_ID = 'v1';
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const JWKS_TTL_MS = 10 * 60 * 1000;
// A token naming a key we don't have makes us fetch the team keys again,
// but at most once a minute, so junk tokens can't make every call fetch.
const FORCE_REFRESH_MS = 60 * 1000;
let teamKeys = { domain: null, keys: null, at: 0, forcedAt: 0 };
let ownKeys = null;

export function b64urlFromBytes(bytes) {
  let s = '';
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBytes(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64urlJson = (o) => b64urlFromBytes(new TextEncoder().encode(JSON.stringify(o)));
const jsonFromB64url = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

// Our signing keys: read from D1, or made once and saved.
export async function getOwnKeys(db) {
  if (ownKeys) return ownKeys;
  await db.prepare(TABLE_SQL).run();
  let row = await db.prepare('SELECT private_jwk, public_jwk FROM access_eval_keys WHERE id = ?').bind(KEY_ID).first();
  if (!row) {
    const pair = await crypto.subtle.generateKey(
      { ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'],
    );
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const kid = b64urlFromBytes(crypto.getRandomValues(new Uint8Array(12)));
    const publicJwk = { kty: pub.kty, n: pub.n, e: pub.e, alg: 'RS256', use: 'sig', kid };
    // Two first calls at once: the second insert is ignored and both read the winner.
    await db.prepare('INSERT OR IGNORE INTO access_eval_keys (id, private_jwk, public_jwk) VALUES (?, ?, ?)')
      .bind(KEY_ID, JSON.stringify({ ...priv, kid }), JSON.stringify(publicJwk)).run();
    row = await db.prepare('SELECT private_jwk, public_jwk FROM access_eval_keys WHERE id = ?').bind(KEY_ID).first();
  }
  const privateJwk = JSON.parse(row.private_jwk);
  const publicJwk = JSON.parse(row.public_jwk);
  const { kid, ...importable } = privateJwk;
  const signKey = await crypto.subtle.importKey('jwk', { ...importable, alg: 'RS256' }, ALG, false, ['sign']);
  ownKeys = { publicJwk, signKey, kid: publicJwk.kid };
  return ownKeys;
}

export function resetCachesForTest() { ownKeys = null; teamKeys = { domain: null, keys: null, at: 0, forcedAt: 0 }; }

export async function signJwt(payload, keys) {
  const head = b64urlJson({ alg: 'RS256', kid: keys.kid, typ: 'JWT' });
  const body = b64urlJson(payload);
  const sig = await crypto.subtle.sign(ALG.name, keys.signKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64urlFromBytes(sig)}`;
}

async function getTeamKeys(teamDomain, fetchImpl, force = false) {
  const cached = teamKeys.domain === teamDomain && teamKeys.keys;
  if (cached && !force && Date.now() - teamKeys.at < JWKS_TTL_MS) return teamKeys.keys;
  if (cached && force && Date.now() - teamKeys.forcedAt < FORCE_REFRESH_MS) return teamKeys.keys;
  const res = await fetchImpl(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`certs fetch failed: ${res.status}`);
  const body = await res.json();
  teamKeys = {
    domain: teamDomain, keys: Array.isArray(body.keys) ? body.keys : [], at: Date.now(),
    forcedAt: force ? Date.now() : teamKeys.forcedAt,
  };
  return teamKeys.keys;
}

// Verifies the token Access sends: team signature, expiry, issuer, and (when
// the token names one) an audience from ACCESS_AUD.
export async function verifyEvalToken(token, { teamDomain, aud = [], fetchImpl = fetch }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [h, p, s] = parts;
  const header = jsonFromB64url(h);
  const payload = jsonFromB64url(p);
  if (header.alg !== 'RS256') throw new Error('unexpected alg');
  let keys = await getTeamKeys(teamDomain, fetchImpl);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await getTeamKeys(teamDomain, fetchImpl, true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error('unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['verify']);
  const ok = await crypto.subtle.verify(ALG.name, key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');
  const now = Math.floor(Date.now() / 1000);
  // Access always sets exp; a token without one is refused.
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new Error('expired');
  if (payload.iss && payload.iss !== `https://${teamDomain}`) throw new Error('wrong issuer');
  if (payload.aud && aud.length) {
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.some((a) => aud.includes(a))) throw new Error('wrong audience');
  }
  if (!payload.nonce) throw new Error('no nonce');
  return payload;
}

// Who may pass the Organizers policy: anyone listed in org_members for an
// organization, an owner row in admin_users, or an owner named in
// ADMIN_EMAILS (FL-43). What each person then sees is still decided by
// functions/_org_access.js.
export async function isOrganizerEmail(db, email, env = {}) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || !e.includes('@')) return false;
  const owners = String(env.ADMIN_EMAILS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (owners.includes(e)) return true;
  const m = await db.prepare('SELECT 1 AS ok FROM org_members WHERE lower(email) = ? LIMIT 1').bind(e).first();
  if (m) return true;
  const o = await db.prepare("SELECT 1 AS ok FROM admin_users WHERE lower(email) = ? AND role = 'owner' LIMIT 1").bind(e).first();
  return Boolean(o);
}

export function evalEmail(claims) {
  return String(claims?.identity?.email || claims?.email || '').toLowerCase();
}

export function teamConfig(env) {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const aud = (env.ACCESS_AUD || '').split(',').map((a) => a.trim()).filter(Boolean);
  return { teamDomain, aud };
}

// Full evaluate step. Returns { status, body }.
export async function evaluate(db, env, rawBody, fetchImpl = fetch) {
  const { teamDomain, aud } = teamConfig(env);
  if (!teamDomain) return { status: 500, body: { error: 'not configured' } };
  let claims;
  try {
    claims = await verifyEvalToken(rawBody?.token, { teamDomain, aud, fetchImpl });
  } catch {
    return { status: 403, body: { error: 'invalid token' } };
  }
  const allowed = await isOrganizerEmail(db, evalEmail(claims), env);
  const now = Math.floor(Date.now() / 1000);
  const keys = await getOwnKeys(db);
  const token = await signJwt({ success: allowed, iat: now, exp: now + 60, nonce: claims.nonce }, keys);
  return { status: 200, body: { token } };
}
