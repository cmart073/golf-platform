import { expect } from '@playwright/test';
import { testIp, must, trackEvent, siteHeader } from './helpers.mjs';
export const visitor = (page) => siteHeader(page, 'CF-Connecting-IP', testIp());
export const you = (page) => page.getByLabel('You', { exact: true });
export const buddy = (page) => page.getByLabel('Your buddy', { exact: true });
export const go = (page) => page.getByRole('main').getByRole('button', { name: 'Start our round' });
export const more = (page) => page.getByText('Course, holes, strokes and group name');
export const ready = (page) => page.getByRole('heading', { name: /on the tee/ });
export const tokenNow = (page) => new URL(page.url()).pathname.split('/match/')[1];
export async function ctxNow(page) {
  await expect(ready(page)).toBeVisible();
  const href = await page.getByRole('link', { name: 'Open the scorecard' }).getAttribute('href');
  const c = await must('GET', `/api/score/match/${href.split('/match/')[1]}/context`);
  trackEvent(c.event.id);
  return c;
}
export async function startTwo(page) {
  await page.goto('/start');
  await you(page).fill('zz Mike'); await buddy(page).fill('zz Dave');
  await go(page).click();
  return ctxNow(page);
}
// Anything reaching past the right edge (sideways strips aside), or the page scrolling sideways.
export const spill = (page) => page.evaluate(() => {
  const out = [];
  const d = document.documentElement.scrollWidth - innerWidth;
  if (d > 0) out.push(`page is ${d}px too wide`);
  const strip = (e) => { for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true; return false; };
  for (const e of document.querySelectorAll('body *')) {
    if (!e.checkVisibility() || e.closest('.s-hp, .lp-hp') || strip(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.right > innerWidth + 1) out.push(`${e.tagName}.${e.className} ends at ${Math.round(r.right)}: ${(e.textContent || '').slice(0, 24)}`);
  }
  return out.slice(0, 6);
});
// Words hidden inside their own box.
export const clipped = (page) => page.evaluate(() => [...document.querySelectorAll('main *, header *')]
  .filter((e) => e.checkVisibility() && !e.closest('.s-vh') && e.childElementCount === 0 && e.textContent.trim() && /hidden|clip/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1)
  .map((e) => `${e.tagName}.${e.className}: ${e.textContent.slice(0, 30)}`));
export const tinyText = (page) => page.evaluate(() => [...document.querySelectorAll('main input:not([type=radio]):not([type=checkbox]):not([tabindex="-1"]), main select')]
  .filter((e) => e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => `${e.id || e.name} ${getComputedStyle(e).fontSize}`));
