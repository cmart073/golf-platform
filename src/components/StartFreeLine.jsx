// FL-66: under a group-plan leaderboard or results page, one line that
// invites the buddy who opened the link to start their own free round.
// Never on outing or course boards (those carry the organizer's sponsors).
import React from 'react';

export const FREE_START_HREF = '/?plan=free#book';

export default function StartFreeLine({ show }) {
  if (!show) return null;
  return (
    <p className="start-free-line">
      Playing this week? <a href={FREE_START_HREF}>Start your own free round</a>
    </p>
  );
}
