import { useEffect, useState } from 'react';

/** Needs a second tap within 3 seconds, so a mis-tap deletes nothing. */
export function DeleteButton({ label = 'Delete', block = false, disabled, onDelete }: { label?: string; block?: boolean; disabled?: boolean; onDelete: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button className={`btn danger${block ? ' block' : ''}`} disabled={disabled} onClick={() => (armed ? onDelete() : setArmed(true))}>
      {armed ? 'Tap to confirm' : label}
    </button>
  );
}
