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

console.log('All hardening tests passed');
