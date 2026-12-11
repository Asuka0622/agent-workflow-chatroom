import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import { App } from './App';
import { I18nProvider } from './i18n';
import './styles.css';
// Apple macOS Sequoia Native Pro Design System (default visual layer)
import './apple.css';
// Optional alternate skin keyed on html[data-skin='terminal']
import './skins/terminal.css';
import './extension-center.css';
import './liquid-glass.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
