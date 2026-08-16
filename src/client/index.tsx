import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

const host = document.getElementById('root');
if (!host) throw new Error('Root element missing from index.html');

createRoot(host).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
