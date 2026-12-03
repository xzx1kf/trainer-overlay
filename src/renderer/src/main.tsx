import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Overlay } from './overlay/Overlay';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// The overlay window loads the same page with #overlay.
const isOverlay = window.location.hash === '#overlay';
if (isOverlay) document.documentElement.classList.add('overlay-view');

createRoot(root).render(<StrictMode>{isOverlay ? <Overlay /> : <App />}</StrictMode>);
