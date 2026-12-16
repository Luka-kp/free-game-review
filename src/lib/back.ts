import { useEffect, useRef } from 'react';

// Android's back button (and the mouse's) goes back in the page's history and
// closes the app when there is none. Each open screen holds one history entry,
// so back leaves that screen instead. Every entry stores how many screens were
// open, which tells a step back by the user from our own tidying up.
const screens: (() => void)[] = [];
let timer = 0;
let moving = false;
history.scrollRestoration = 'manual'; // each screen decides that itself

const depth = (): number => history.state?.screens ?? 0;

/** Makes the history as deep as the number of open screens. */
function sync() {
  if (moving) return;
  const extra = depth() - screens.length;
  if (extra > 0) {
    moving = true;
    history.go(-extra);
  }
  for (let d = depth() + 1; d <= screens.length; d++) history.pushState({ screens: d }, '');
}

// A moment later, so that one screen replacing another needs no change at all.
function syncSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(sync);
}

window.addEventListener('popstate', () => {
  if (moving) moving = false;
  else while (screens.length > depth()) screens.pop()!();
  syncSoon();
});
syncSoon(); // a reload keeps the entries but closes the screens

/** Calls `onBack` when the user goes back while this component is on screen. */
export function useBack(onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    const handler = () => latest.current();
    screens.push(handler);
    syncSoon();
    return () => {
      const i = screens.indexOf(handler);
      if (i >= 0) screens.splice(i, 1);
      syncSoon();
    };
  }, []);
}
