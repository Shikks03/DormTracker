import { useState } from 'react';
import { deleteSession, newId, saveSession } from '../data/db';
import { formatDateTime, formatTime } from '../domain/dates';
import { chooseModel, estimate } from '../domain/model';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { FORGOTTEN_HOURS, isForgotten, lastSetpoint, nextClock, runningSession, sessionProblem } from '../domain/sessions';
import type { AcSession, Reading, Settings } from '../domain/types';
import { SessionEditor } from './SessionEditor';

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
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className={`card ac-card${running ? ' on' : ''}`}>
        {running ? (
          <On session={running} observations={observations} settings={settings} now={now} onEdit={() => setEditing(true)} />
        ) : (
          <Off sessions={sessions} readings={readings} />
        )}
      </div>
      {editing && running && (
        <SessionEditor
          session={running}
          isNew={false}
          others={sessions}
          onSave={(s) => { void saveSession(s); setEditing(false); }}
          onDelete={() => { void deleteSession(running.id); setEditing(false); }}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

function Off({ sessions, readings }: { sessions: AcSession[]; readings: Reading[] }) {
  const [setpoint, setSetpoint] = useState(lastSetpoint(sessions, readings)?.toString() ?? '');
  const [offAt, setOffAt] = useState('');
  const [error, setError] = useState('');
  const degrees = Number(setpoint.replace(',', '.'));
  const valid = setpoint.trim() !== '' && Number.isFinite(degrees);

  const turnOn = async () => {
    const now = Date.now();
    const s: AcSession = {
      id: newId(),
      startAt: new Date(now).toISOString(),
      endAt: offAt ? nextClock(offAt, now) : null,
      setpoint: degrees,
      outdoorAvg: null,
    };
    const problem = sessionProblem(s, sessions, now);
    if (problem) setError(problem);
    else await saveSession(s);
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
      <button className="btn primary block" disabled={!valid} onClick={() => void turnOn()}>AC on</button>
      {error && <p className="flag" role="alert">{error}</p>}
    </div>
  );
}

interface OnProps {
  session: AcSession;
  observations: Observation[];
  settings: Settings;
  now: number;
  onEdit: () => void;
}

function On({ session: s, observations, settings, now, onEdit }: OnProps) {
  const [, refresh] = useState(0);
  const hours = (now - Date.parse(s.startAt)) / 3_600_000;
  const choice = s.setpoint === null ? null : chooseModel(observations, s.setpoint);
  const soFar = choice ? estimate(choice, hours, null).kWh : null;
  // On and off within a minute is a mis-tap, not AC use.
  const turnOff = () => {
    const end = Date.now();
    void (end - Date.parse(s.startAt) < 60_000 ? deleteSession(s.id) : saveSession({ ...s, endAt: new Date(end).toISOString() }));
  };
  const forgotten = isForgotten(s, now) && !confirmedOn.has(s.id);

  return (
    <div className="stack">
      <div>
        <b>On since {hours < FORGOTTEN_HOURS ? formatTime(s.startAt) : formatDateTime(s.startAt)}{s.setpoint !== null && ` · ${s.setpoint}°C`}</b>
        {s.endAt && <div className="muted">Turns off at {formatTime(s.endAt)}</div>}
        {soFar !== null && (
          <div className="muted">
            About {soFar.toFixed(1)} kWh so far{settings.pricePerKWh > 0 && ` (${formatMoney(soFar * settings.pricePerKWh, settings.currency)})`}
          </div>
        )}
      </div>
      {forgotten ? (
        <>
          <p className="flag">Is the AC still on?</p>
          <div className="row">
            <button className="btn grow" onClick={() => { confirmedOn.add(s.id); refresh((x) => x + 1); }}>Still on</button>
            <button className="btn primary grow" onClick={onEdit}>Set off time</button>
          </div>
        </>
      ) : (
        <div className="row">
          <button className="btn grow" onClick={onEdit}>Edit</button>
          <button className="btn primary grow" onClick={turnOff}>AC off</button>
        </div>
      )}
    </div>
  );
}
