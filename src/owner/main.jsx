// The owner area: an app of its own (FL-91), built by vite.owner.config.js
// into dist/owner and served only by functions/owner, behind its sign-in.
// No service worker and no offline scores here.
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AREA } from '../area.js';
import { areaRoutes } from '../AreaRoutes.jsx';
import OwnerHome from './OwnerHome.jsx';
import { reportCrashes } from '../crashReports.js';
import '../index.css';

reportCrashes(`${AREA}/api/client-error`);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {areaRoutes(<OwnerHome />)}
        <Route path="*" element={<Navigate to={AREA} replace />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
