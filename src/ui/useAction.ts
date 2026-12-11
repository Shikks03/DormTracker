import { useRef, useState } from 'react';

/** Runs one save or delete at a time, so a double tap can't do it twice, and remembers if it failed. */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (action: () => unknown) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, failed, run };
}
