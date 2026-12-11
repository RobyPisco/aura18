import React from 'react';
import ReactDOM from 'react-dom/client';
import { initLanguage } from './lib/language';
import './fonts';
import './index.css';

// The language is set BEFORE the app is loaded: texts prepared when its modules load
// (menus, presets) must already come out in this device's language.
initLanguage();

void import('./App').then(({ App }) => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
