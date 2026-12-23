import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { isOverlayPanel } from '../../core';
import { App } from './App';
import { Overlay } from './overlay/Overlay';
import { SettingsApp } from './SettingsApp';
import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// The overlay windows load the same page with #overlay-graph / #overlay-metrics.
const match = /^#overlay-(.+)$/.exec(window.location.hash);
const panel = match && isOverlayPanel(match[1]) ? match[1] : null;
if (panel) document.documentElement.classList.add('overlay-view');

// The Settings window loads it with #settings.
const view = panel ? (
  <Overlay panel={panel} />
) : window.location.hash === '#settings' ? (
  <SettingsApp />
) : (
  <App />
);

createRoot(root).render(<StrictMode>{view}</StrictMode>);
