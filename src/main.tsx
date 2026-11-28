import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './styles.css';
import { initStorage } from './lib/storage';

// Settings are read synchronously at module load (sounds, last username), so
// load them before importing the rest of the app.
void initStorage().then(async () => {
  const { applySavedTheme } = await import('./lib/themes');
  applySavedTheme();
  const { default: App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
