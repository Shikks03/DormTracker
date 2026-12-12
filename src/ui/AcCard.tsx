import { useState } from 'react';
import { deleteSession, listSessions, newId, saveSession } from '../data/db';
import { formatDateTime, formatTime } from '../domain/dates';
import { chooseModel, estimate } from '../domain/model';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { FORGOTTEN_HOURS, isForgotten, lastSetpoint, nextClock, parseSetpoint, runningSession, sessionProblem, setpointProblem } from '../domain/sessions';
import type { AcSession, Reading, Settings } from '../domain/types';
import { SessionEditor } from './SessionEditor';
import { useAction } from './useAction';

interface Props {
  sessions: AcSession[];
  readings: Reading[];
  observations: Observation[];
  settings: Settings;
  now: number;
}

// Sessions the user said are still on; asked again the next time the app is opened.
const confirmedOn = new Set<string>();

export function AcCard({ sessions, readings, observations, settings, now }: Props) {
  const running = runningSession(sessions, now);
  // The session itself, not just "open": the AC can go off by plan while the editor is open.
  const [editor, setEditor] = useState<{ session: AcSession; askOffTime: boolean } | null>(null);
  const latest = lastSetpoint(sessions, readings);
  return (
    <>
      <div className={`card ac-card${running ? ' on' : ''}`}>
        {running ? (
          <On session={running} observations={observations} settings={settings} now={now} onEdit={(askOffTime) => setEditor({ session: running, askOffTime })} />
        ) : (
          <Off key={latest} latest={latest} />
        )}
      </div>
      {editor && (
        <SessionEditor
          session={editor.session}
          isNew={false}
          askOffTime={editor.askOffTime}
          others={sessions}
          onSave={async (s) => { await saveSession(s); setEditor(null); }}
          onDelete={async () => { await deleteSession(editor.session.id); setEditor(null); }}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

function Off({ latest }: { latest: number | null }) {
  const [setpoint, setSetpoint] = useState(latest?.toString() ?? '');
  const [offAt, setOffAt] = useState('');
  const [error, setError] = useState('');
  const { busy, failed, run } = useAction();
  const degrees = parseSetpoint(setpoint);

  const turnOn = async () => {
    const now = Date.now();
    const s: AcSession = {
      id: newId(),
      startAt: new Date(now).toISOString(),
      endAt: offAt ? nextClock(offAt, now) : null,
      setpoint: degrees,
      outdoorAvg: null,
    };
    const problem = sessionProblem(s, await listSessions(), now);
    setError(problem ?? '');
    if (!problem) await saveSession(s);
  };

  return (
    <div className="stack">
      <div className="row">
        <label className="field grow">
          <span>AC setting (°C)</span>
          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
        </label>
        <label className="field grow">
          <span>Turns off at (optional)</span>
          <input type="time" value={offAt} onChange={(e) => setOffAt(e.target.value)} />
        </label>
      </div>
      <button className="btn primary block" disabled={degrees === null || busy} onClick={() => void run(turnOn)}>AC on</button>
      {setpointProblem(setpoint) && <p className="flag" role="alert">{setpointProblem(setpoint)}</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      {failed && <p className="flag" role="alert">That didn't work. Try again.</p>}
    </div>
  );
}

interface OnProps {
  session: AcSession;
  observations: Observation[];
  settings: Settings;
  now: number;
  onEdit: (askOffTime: boolean) => void;
}

function On({ session: s, observations, settings, now, onEdit }: OnProps) {
  const [, refresh] = useState(0);
  const { busy, failed, run } = useAction();
  const hours = (now - Date.parse(s.startAt)) / 3_600_000;
  const choice = s.setpoint === null ? null : chooseModel(observations, s.setpoint);
  const soFar = choice ? estimate(choice, hours, null).kWh : null;
  // On and off within a minute is a mis-tap, not AC use.
  const turnOff = async () => {
    const end = Date.now();
    // If it just went off by plan, keep that time; saving it again only refreshes the card.
    if (s.endAt !== null && Date.parse(s.endAt) <= end) await saveSession(s);
    else if (end - Date.parse(s.startAt) < 60_000) await deleteSession(s.id);
    else await saveSession({ ...s, endAt: new Date(end).toISOString() });
  };
  const forgotten = isForgotten(s, now) && !confirmedOn.has(s.id);

  return (
    <div className="stack">
      <div>
        <b>On since {hours < FORGOTTEN_HOURS ? formatTime(s.startAt) : formatDateTime(s.startAt)}{s.setpoint !== null && ` · ${s.setpoint}°C`}</b>
        {s.endAt && <div className="muted">Turns off at {(Date.parse(s.endAt) - now < FORGOTTEN_HOURS * 3_600_000 ? formatTime : formatDateTime)(s.endAt)}</div>}
        {soFar !== null && (
          <div className="muted">
            {choice?.rough ? 'Rough guess: about' : 'About'} {soFar.toFixed(1)} kWh so far{settings.pricePerKWh > 0 && ` (${formatMoney(soFar * settings.pricePerKWh, settings.currency)})`}
          </div>
        )}
      </div>
      {forgotten ? (
        <>
          <p className="flag">Is the AC still on?</p>
          <div className="row">
            <button className="btn grow" onClick={() => { confirmedOn.add(s.id); refresh((x) => x + 1); }}>Still on</button>
            <button className="btn primary grow" onClick={() => onEdit(true)}>Set off time</button>
          </div>
        </>
      ) : (
        <div className="row">
          <button className="btn grow" onClick={() => onEdit(false)}>Edit</button>
          <button className="btn primary grow" disabled={busy} onClick={() => void run(turnOff)}>AC off</button>
        </div>
      )}
      {failed && <p className="flag" role="alert">That didn't work. Try again.</p>}
    </div>
  );
}
