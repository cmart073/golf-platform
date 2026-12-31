import React from 'react';
import { Link } from 'react-router-dom';

// FL-30: one plain notice line under a start button. No checkbox: using the
// service means agreeing, as the Terms say. FL-28 reuses this elsewhere.
export default function AgreeLine({ className = 'lp-book-fine' }) {
  return (
    <p className={`agree-line ${className}`}>
      By continuing you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy policy</Link>.
    </p>
  );
}
