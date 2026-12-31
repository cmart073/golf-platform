// FL-94: the top bar and footer of the new public pages. The menu points at
// today's pages and sections; each new page takes its own place here as it
// goes live. Plain links, so every page opens at its top.
import React, { useEffect, useRef, useState } from 'react';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '../lib/contact.js';
import { START_PATH } from '../lib/startLinks.js';
import '../styles/site.css';

const MENU = [
  { href: '/golf-groups', label: 'Golf groups', note: 'Match play, skins and your season' },
  { href: '/golf-trips', label: 'Golf trips', note: 'One leaderboard for the whole trip' },
  { href: '/#pricing', label: 'Outings and courses', note: 'Charity, company and club events, set up for you' },
];

const FOOT = [
  ['Play', [[START_PATH, 'Start a free round'], ['/golf-groups', 'Golf groups'], ['/golf-trips', 'Golf trips']]],
  ['Games', [['/skins', 'Skins'], ['/match-play', 'Match play'], ['/nassau', 'Nassau']]],
  ['Host', [['/#pricing', 'Outings and courses'], ['/login', 'Organizer sign-in']]],
  ['Fairways Live', [['/login', 'Get back to your round'], ['/privacy', 'Privacy'], ['/terms', 'Terms']]],
];

function TopBar() {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <header className="s-top">
      <a href="/" className="s-logo"><img src="/brand/fairways-live-logo.svg" alt="Fairways Live" width="177" height="40" /></a>
      <nav id="s-menu" className={open ? 's-menu is-open' : 's-menu'} aria-label="Site">
        {MENU.map((m) => <a key={m.href} href={m.href}>{m.label}<small>{m.note}</small></a>)}
      </nav>
      <a href="/login" className="s-toplink">My round</a>
      <button type="button" ref={button} className="s-toplink s-menubtn" aria-expanded={open} aria-controls="s-menu" onClick={() => setOpen((v) => !v)}>{open ? 'Close' : 'Menu'}</button>
    </header>
  );
}

export default function SiteFrame({ children }) {
  return (
    <div className="s-site">
      <TopBar />
      <main>{children}</main>
      <footer className="s-foot">
        <div className="s-footcols">
          {FOOT.map(([title, links]) => (
            <div key={title}>
              <strong>{title}</strong>
              {links.map(([href, label]) => <a key={label} href={href}>{label}</a>)}
            </div>
          ))}
        </div>
        <p>Questions? <a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>. No ads. Points only, never money. © {new Date().getFullYear()} Fairways Live</p>
      </footer>
    </div>
  );
}
