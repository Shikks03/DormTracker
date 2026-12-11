import { useEffect, useState } from 'react';
import { fromLocalInput, toLocalInput } from '../domain/dates';
import { sessionProblem } from '../domain/sessions';
import type { AcSession } from '../domain/types';

interface Props {
  session: AcSession;
  isNew: boolean; // a new session needs an off time (or "still on") before it can be saved
  others: AcSession[];
  onSave: (s: AcSession) => void;
  onDelete?: () => void;
  onClose: () => void;
}

/** Keeps the exact stored time when the minute shown in the input wasn't changed. */
const unchangedOr = (input: string, original: string | null) =>
  original !== null && input === toLocalInput(original) ? original : fromLocalInput(input);

export function SessionEditor({ session, isNew, others, onSave, onDelete, onClose }: Props) {
  const [start, setStart] = useState(toLocalInput(session.startAt));
  const [end, setEnd] = useState(session.endAt ? toLocalInput(session.endAt) : '');
  const [stillOn, setStillOn] = useState(!isNew && session.endAt === null);
  const [setpoint, setSetpoint] = useState(session.setpoint?.toString() ?? '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const degrees = Number(setpoint.replace(',', '.'));
  const complete = start !== '' && (stillOn || end !== '') && setpoint.trim() !== '' && Number.isFinite(degrees);
  const next: AcSession | null = complete
    ? {
        ...session,
        startAt: unchangedOr(start, session.startAt),
        endAt: stillOn ? null : unchangedOr(end, session.endAt),
        setpoint: degrees,
      }
    : null;
  const problem = next && sessionProblem(next, others, Date.now());

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet stack" role="dialog" aria-modal="true" aria-label="AC time" onClick={(e) => e.stopPropagation()}>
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
        <div className="row">
          <button className="btn grow" onClick={onClose}>Cancel</button>
          <button className="btn primary grow" disabled={!next || problem !== null} onClick={() => next && onSave(next)}>Save</button>
        </div>
        {onDelete && <button className="btn danger block" onClick={onDelete}>Delete this AC time</button>}
      </div>
    </div>
  );
}
