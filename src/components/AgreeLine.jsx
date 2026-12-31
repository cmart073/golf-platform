import React from 'react';
import { Link } from 'react-router-dom';
import { OWNER_AREA, publicOrigin } from '../area.js';

// The owner area has no Terms page of its own, so there it opens the site's.
function Doc({ to, children }) {
  return OWNER_AREA ? <a href={publicOrigin() + to} target="_blank" rel="noopener">{children}</a> : <Link to={to}>{children}</Link>;
}

// FL-30: one plain notice line under a start button. No checkbox: using the
// service means agreeing, as the Terms say. FL-28 reuses this elsewhere.
export default function AgreeLine({ className = 'lp-book-fine' }) {
  return (
    <p className={`agree-line ${className}`}>
      By continuing you agree to the <Doc to="/terms">Terms</Doc> and <Doc to="/privacy">Privacy policy</Doc>.
    </p>
  );
}
