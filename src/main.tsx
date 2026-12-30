import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import { App } from './App';
import { SkydiveVoiceBar } from './components/SkydiveVoiceBar';
import { I18nProvider } from './i18n';
import './styles.css';
// Apple macOS Sequoia Native Pro Design System (default visual layer)
import './apple.css';
// Optional alternate skin keyed on html[data-skin='terminal']
import './skins/terminal.css';
import './extension-center.css';
import './liquid-glass.css';
import './skins/graphite.css';

const isSkydiveBar =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('skydiveBar') === '1';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      {isSkydiveBar ? <SkydiveVoiceBar /> : <App />}
    </I18nProvider>
  </React.StrictMode>,
);
