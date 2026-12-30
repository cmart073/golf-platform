// Talks to the stand-in (sim.mjs) under the site's real host names, with
// real signed tokens. Never leaves this machine.
import https from 'node:https';
import http from 'node:http';
import { FRONT, CONTROL } from './sim.mjs';
export const RUN = Date.now().toString(36);
export const control = (q) => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port: CONTROL, path: q, agent: false }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => ok(t)); }).on('error', no); });
export const token = (email, app, life = '') => control(`/mint?email=${encodeURIComponent(email)}&app=${app}${life !== '' ? `&life=${life}` : ''}`);
// port: FRONT goes through Access; 8801/8802 straight to the site, as if Access weren't there.
export function send(method, host, path, { cookie, jwt, body, headers = {}, port = FRONT } = {}) {
  const h = { Host: host, ...headers };
  if (cookie) h.Cookie = `CF_Authorization=${cookie}`;
  if (jwt) h['Cf-Access-Jwt-Assertion'] = jwt;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return new Promise((ok, no) => {
    const r = https.request({ host: '127.0.0.1', port, path, method, headers: h, rejectUnauthorized: false, agent: false }, (x) => {
      let t = ''; x.setEncoding('utf8'); x.on('data', (d) => { t += d; });
      x.on('end', () => { let data = t; try { data = JSON.parse(t); } catch { /* page */ } ok({ status: x.statusCode, text: t, data, headers: x.headers, to: x.headers.location || '' }); });
    });
    r.on('error', no); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
