// Input cleaning used by the admin and public endpoints.
import assert from 'node:assert/strict';
import { cleanSlug, cleanUrl } from '../functions/_shared.js';
import { sameOrigin } from '../functions/_rate_limit.js';

const t = (name, fn) => { fn(); console.log('PASS', name); };

t('slugs keep only letters, numbers and dashes', () => {
  assert.equal(cleanSlug('Spring Scramble 2027'), 'spring-scramble-2027');
  assert.equal(cleanSlug('../../Admin<script>'), 'admin-script');
  assert.equal(cleanSlug('Café Open'), 'cafe-open');
  assert.equal(cleanSlug('---'), '');
  assert.equal(cleanSlug('x'.repeat(200)).length, 80);
});

t('only http and https addresses are accepted', () => {
  assert.equal(cleanUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
  assert.equal(cleanUrl(''), null);
  assert.equal(cleanUrl(null), null);
  assert.equal(cleanUrl('javascript:alert(1)'), undefined);
  assert.equal(cleanUrl('data:text/html,hi'), undefined);
  assert.equal(cleanUrl('https://a b.com'), undefined);
  assert.equal(cleanUrl('not a url'), undefined);
});

t('posts from another site are refused', () => {
  const req = (origin) => new Request('https://fairwayslive.com/api/public/lead', { method: 'POST', headers: origin ? { Origin: origin } : {} });
  assert.equal(sameOrigin(req('https://fairwayslive.com')), true);
  assert.equal(sameOrigin(req(null)), true);
  assert.equal(sameOrigin(req('https://evil.example')), false);
});


// FL-1 hole sponsors: name and hole checks.
const { cleanSponsorName, cleanHoleNumber, holeSponsorMap } = await import('../functions/_sponsors.js');

t('sponsor names are plain, trimmed and at most 60 characters', () => {
  assert.equal(cleanSponsorName(null), null);
  assert.equal(cleanSponsorName('   '), null);
  assert.equal(cleanSponsorName('  Acme\u0007  Hardware\n'), 'Acme Hardware');
  assert.equal(cleanSponsorName('Bob\u202eevil'), 'Bobevil');
  assert.equal(cleanSponsorName('x'.repeat(60)), 'x'.repeat(60));
  assert.ok(cleanSponsorName('x'.repeat(61)).error);
  assert.ok(cleanSponsorName(42).error);
  assert.equal(cleanSponsorName('<b>Acme</b>'), '<b>Acme</b>', 'kept as text; React escapes it');
});

t('sponsor hole must be a whole number on the course, or the whole event', () => {
  assert.deepEqual(cleanHoleNumber(null, 18), { value: null });
  assert.deepEqual(cleanHoleNumber('', 18), { value: null });
  assert.deepEqual(cleanHoleNumber(7, 18), { value: 7 });
  assert.deepEqual(cleanHoleNumber('9', 9), { value: 9 });
  assert.ok(cleanHoleNumber(10, 9).error);
  assert.ok(cleanHoleNumber(0, 18).error);
  assert.ok(cleanHoleNumber(7.5, 18).error);
  assert.ok(cleanHoleNumber('7; DROP TABLE x', 18).error);
  assert.ok(cleanHoleNumber(-1, 18).error);
  assert.deepEqual(cleanHoleNumber(18, undefined), { value: 18 });
});

t('hole sponsor map keeps hole rows only, first wins', () => {
  const m = holeSponsorMap([
    { hole_number: null, logo_url: 'https://a', name: 'Event' },
    { hole_number: 7, logo_url: 'https://b', name: 'Acme', link_url: 'https://acme' },
    { hole_number: 7, logo_url: 'https://c', name: 'Second' },
    { logo_url: 'https://d' },
  ]);
  assert.deepEqual(Object.keys(m), ['7']);
  assert.deepEqual(m[7], { name: 'Acme', logo_url: 'https://b', link_url: 'https://acme' });
  assert.deepEqual(holeSponsorMap(undefined), {});
});

console.log('All hardening tests passed');


// FL-12: brand copy stays location-free (no town or state tag on the public site).
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const files = ['index.html', ...readdirSync(new URL('src/pages/', root)).filter((f) => f.endsWith('.jsx')).map((f) => `src/pages/${f}`)];
  t('public site copy names no town or state', () => {
    for (const f of files) {
      const text = readFileSync(new URL(f, root), 'utf8');
      assert.doesNotMatch(text, /peoria|central illinois|bloomington|, IL\b/i, `${f} has a location tag`);
    }
  });
}
