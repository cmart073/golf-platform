// FL-99: /sample. A made-up outing anyone can play with, or send to the
// committee. Runs in the page; nothing is saved or sent.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SiteFrame from '../components/SiteFrame.jsx';
import TvBoard, { BoardRows, SAMPLE_EVENT } from '../components/TvBoard.jsx';
import { readBooking } from '../lib/bookDraft.js';
import { POSTS, outingAfter } from '../lib/samples.js';
import { START_PATH, bookLink } from '../lib/startLinks.js';
import { usePageTitle } from '../lib/usePageTitle.js';
import { PAGE_META } from '../../functions/_seo_pages.js';

export default function Sample() {
  usePageTitle(PAGE_META['/sample'].title);
  const [posted, setPosted] = useState(0);
  const [tv, setTv] = useState(false);
  const [mine] = useState(readBooking); // the event tried on the outings page
  const board = outingAfter(posted);
  const over = posted === POSTS.length;
  return (
    <SiteFrame bar={<><Link className="s-b" to={bookLink('outing')}>Ask for our date</Link><Link className="s-b s-o" to={START_PATH}>Free round</Link></>}>
      <section className="s-sec">
        <div className="s-in s-split">
          <div className="s-head">
            <h1>{tv ? 'What the clubhouse sees' : 'What your golfers see'}</h1>
            <p className="s-sub">A made-up scramble with made-up teams. Post a score and watch the board move.</p>
            <p className="s-row"><button type="button" className="s-b" onClick={() => setPosted(over ? 0 : posted + 1)}>{over ? 'Start over' : 'Post the next score'}</button>
              <button type="button" className="s-b s-o" onClick={() => setTv(!tv)}>{tv ? 'See the phone view' : 'See it on the TV'}</button></p>
            <p className={board.said ? 's-msg' : undefined} role="status">{board.said}</p>
          </div>
          {tv ? <TvBoard name={mine.organization} color={mine.color} board={board} />
            : <div className="s-card"><p className="s-hd"><b>{mine.organization.trim() || SAMPLE_EVENT}</b><span className="s-live">Live</span></p><BoardRows {...board} /><p className="s-fine">Sample board. The teams are made up.</p></div>}
        </div>
      </section>
      <section className="s-sec s-white">
        <div className="s-in s-split">
          <h2 className="s-h2">Want this for yours?</h2>
          <p className="s-row"><Link className="s-b" to={bookLink('outing')}>Ask for our date</Link><Link className="s-b s-o" to={START_PATH}>Start a free round</Link></p>
        </div>
      </section>
    </SiteFrame>
  );
}
