import { useEffect, useState } from 'react';

/** Current time in ms. Re-renders every 30 s and whenever the app comes back to the front.
 *  The time is read on every render: a stored value would lag behind a session that was just
 *  started or stopped, and the card would go on showing the old state. */
export function useNow(): number {
  const [, render] = useState(0);
  useEffect(() => {
    const tick = () => render((n) => n + 1);
    const t = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return Date.now();
}
