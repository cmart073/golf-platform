// The screens both signed-in areas share (FL-91): one organization, the new
// event wizard and one event. Each area brings its own home page.
import React from 'react';
import { Route, Link } from 'react-router-dom';
import { AREA, AREA_NAME, OWNER_AREA } from './area.js';
import OrgDetail from './pages/OrgDetail';
import EventDetail from './pages/EventDetail';
import EventPage from './pages/EventPage';
import EventWizard from './pages/EventWizard';
import NewEvent from './pages/NewEvent';
import AuditLog from './pages/AuditLog';
import PrintResults from './pages/PrintResults';
import SponsorReport from './pages/SponsorReport';
import QRPack from './pages/QRPack';
import { usePageTitle } from './lib/usePageTitle.js';

function AreaBar() {
  usePageTitle(AREA_NAME);
  return (
    <div className="top-bar top-bar-admin no-print">
      <Link to={AREA} style={{ display: 'flex', alignItems: 'center' }}>
        <img src="/brand/fairways-live-logo-dark.svg" alt="Fairways Live" width="186" height="42" style={{ height: '42px', width: 'auto' }} />
      </Link>
    </div>
  );
}

const page = (path, screen) => <Route path={AREA + path} element={<><AreaBar />{screen}</>} />;

export function areaRoutes(home) {
  return (
    <>
      {page('', home)}
      {page('/org/:orgId', <OrgDetail />)}
      {page('/wizard', OWNER_AREA ? <EventWizard /> : <NewEvent />)}
      {page('/event/:eventId', OWNER_AREA ? <EventDetail /> : <EventPage />)}
      {page('/event/:eventId/qr-pack', <QRPack />)}
      {page('/event/:eventId/audit', <AuditLog />)}
      <Route path={`${AREA}/event/:eventId/print`} element={<PrintResults />} />
      <Route path={`${AREA}/event/:eventId/sponsor-report`} element={<SponsorReport />} />
    </>
  );
}
