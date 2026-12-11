import { useEffect, useState } from 'react';
import { fromLocalInputOr, toLocalInput } from '../domain/dates';
import { parseSetpoint, sessionProblem, setpointProblem } from '../domain/sessions';
import type { AcSession } from '../domain/types';
import { DeleteButton } from './DeleteButton';
import { useAction } from './useAction';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  session: AcSession;
  isNew: boolean; // a new session needs an off time (or "still on") before it can be saved
  askOffTime?: boolean; // opened to say when the AC went off, so don't start on "Still on"
  others: AcSession[];
  onSave: (s: AcSession) => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
  onClose: () => void;
}

export function SessionEditor({ session, isNew, askOffTime = false, others, onSave, onDelete, onClose }: Props) {
  const [start, setStart] = useState(toLocalInput(session.startAt));
  const [end, setEnd] = useState(session.endAt ? toLocalInput(session.endAt) : '');
  const [stillOn, setStillOn] = useState(!isNew && !askOffTime && session.endAt === null);
  const [setpoint, setSetpoint] = useState(session.setpoint?.toString() ?? '');

  const { busy, failed, run } = useAction();
  const sheet = useDialogFocus<HTMLDivElement>();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const degrees = parseSetpoint(setpoint);
  const blank = setpoint.trim() === '';
  // Converted sessions may have no setting. Their times can be fixed without making one up.
  const settingOk = degrees !== null || (blank && !isNew && session.setpoint === null);
  const complete = start !== '' && (stillOn || end !== '') && settingOk;
  const next: AcSession | null = complete
    ? {
        ...session,
        startAt: fromLocalInputOr(start, session.startAt),
        endAt: stillOn ? null : fromLocalInputOr(end, session.endAt),
        setpoint: degrees,
      }
    : null;
  const problem = setpointProblem(setpoint) ?? (next && sessionProblem(next, others, Date.now()));

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={sheet} tabIndex={-1} className="sheet stack" role="dialog" aria-modal="true" aria-label="AC time" onClick={(e) => e.stopPropagation()}>
        <h2>{isNew ? 'Add AC time' : 'Edit AC time'}</h2>
        <label className="field">
          <span>Turned on</span>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          <span>Turned off</span>
          <input type="datetime-local" value={stillOn ? '' : end} disabled={stillOn} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={stillOn} onChange={(e) => setStillOn(e.target.checked)} />
          <span>Still on</span>
        </label>
        <label className="field">
          <span>AC setting (°C)</span>
          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
        </label>
        {problem && <p className="flag" role="alert">{problem}</p>}
        {failed && <p className="flag" role="alert">That didn't work. Try again.</p>}
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" disabled={!next || problem !== null || busy} onClick={() => next && void run(() => onSave(next))}>Save</button>
        </div>
        {onDelete && <DeleteButton block label="Delete this AC time" disabled={busy} onDelete={() => void run(onDelete)} />}
      </div>
    </div>
  );
}
