import { useEffect, useState } from 'react';
import { deleteReading, deleteSession, newId, saveSession } from '../data/db';
import { atTime, dateKey, formatDateTime, parseKey } from '../domain/dates';
import { formatMoney } from '../domain/money';
import { MIN_AC_HOURS } from '../domain/observations';
import type { Period } from '../domain/periods';
import { lastSetpoint, missingNights, overlapHours, periodAcHours, periodSetpoint, sortSessions } from '../domain/sessions';
import type { AcSession, Reading, Settings } from '../domain/types';
import { SessionEditor } from './SessionEditor';
import { SessionRow } from './SessionRow';
import { useObjectUrl } from './useObjectUrl';

interface Props {
  date: string;
  periods: Period[];
  readings: Reading[]; // taken on this date
  allReadings: Reading[];
  sessions: AcSession[];
  settings: Settings;
  onClose: () => void;
  onAdd: () => void;
  onEdit: (r: Reading) => void;
}

export function DaySheet({ date, periods, readings, allReadings, sessions, settings, onClose, onAdd, onEdit }: Props) {
  const [editor, setEditor] = useState<{ session: AcSession; isNew: boolean } | null>(null);
  const shown = sortSessions(
    sessions.filter(
      (s) =>
        dateKey(new Date(s.startAt)) === date ||
        periods.some((p) => overlapHours(s, Date.parse(p.start.takenAt), Date.parse(p.end.takenAt)) > 0),
    ),
  );
  const addSession = () => {
    const startAt = new Date(Math.min(atTime(date, 22), Date.now())).toISOString();
    setEditor({ session: { id: newId(), startAt, endAt: null, setpoint: lastSetpoint(sessions, allReadings), outdoorAvg: null }, isNew: true });
  };
  const title = parseKey(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !editor && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, editor]);

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose}>
        <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
          <div className="row" style={{ marginBottom: 12 }}>
            <h2 className="grow" style={{ margin: 0 }}>{title}</h2>
            <button className="btn icon" onClick={onClose} aria-label="Close">×</button>
          </div>
          <button className="btn primary block" style={{ marginBottom: 12 }} onClick={onAdd}>+ Add reading</button>
          {periods.length === 0 && <p className="muted">No usage period covers this date.</p>}
          {periods.map((p) => (
            <PeriodCard key={p.id} p={p} sessions={sessions} settings={settings} onEdit={onEdit} />
          ))}
          <div className="card">
            <h2>AC times</h2>
            {shown.map((s) => (
              <SessionRow key={s.id} session={s} onEdit={() => setEditor({ session: s, isNew: false })} />
            ))}
            <button className="btn block" onClick={addSession}>Add AC time</button>
          </div>
          {readings.length > 0 && (
            <div className="card">
              <h2>Photos taken this day</h2>
              {readings.map((r) => (
                <div key={r.id} className="reading-row">
                  <div className="grow">
                    <div className="num">{r.kWh.toFixed(3)} kWh</div>
                    <small className="muted">{formatDateTime(r.takenAt)}</small>
                  </div>
                  <button className="btn" onClick={() => onEdit(r)}>Edit</button>
                  <DeleteButton id={r.id} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {editor && (
        <SessionEditor
          session={editor.session}
          isNew={editor.isNew}
          others={sessions}
          onSave={(s) => { void saveSession(s); setEditor(null); }}
          onDelete={editor.isNew ? undefined : () => { void deleteSession(editor.session.id); setEditor(null); }}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

function PeriodCard({ p, sessions, settings, onEdit }: { p: Period; sessions: AcSession[]; settings: Settings; onEdit: (r: Reading) => void }) {
  const thumb = useObjectUrl(p.end.photoThumb);
  const hours = periodAcHours(p, sessions);
  const setpoint = periodSetpoint(p, sessions);
  const complete = !p.reset && missingNights(p.start.takenAt, p.end.takenAt, sessions).length === 0;
  return (
    <div className="card">
      {thumb && <img className="thumb" src={thumb} alt="Meter photo for the closing reading" />}
      <dl className="kv">
        <dt>Usage</dt>
        <dd>{p.kWh.toFixed(3)} kWh</dd>
        {p.nights > 1 && (<><dt>Spread</dt><dd>{p.nights} nights · {p.perNight.toFixed(2)}/night</dd></>)}
        {settings.pricePerKWh > 0 && (<><dt>Cost</dt><dd>{formatMoney(p.kWh * settings.pricePerKWh, settings.currency)}</dd></>)}
        <dt>From</dt>
        <dd>{p.start.kWh.toFixed(3)} · {formatDateTime(p.start.takenAt)}</dd>
        <dt>To</dt>
        <dd>{p.end.kWh.toFixed(3)} · {formatDateTime(p.end.takenAt)}</dd>
        <dt>Length</dt>
        <dd>{p.hours.toFixed(1)} h</dd>
        <dt>AC setting</dt>
        <dd>{setpoint !== null ? `${setpoint}°C` : '—'}</dd>
        <dt>AC on</dt>
        <dd>{hours > 0 ? `${hours.toFixed(1)} h${complete ? '' : ' (some times missing)'}` : 'no times'}</dd>
        {hours >= MIN_AC_HOURS && complete && (<><dt>kWh / AC hour</dt><dd>{(p.kWh / hours).toFixed(3)}</dd></>)}
        <dt>Outdoor</dt>
        <dd>
          {p.end.outdoorAvg !== null
            ? `avg ${p.end.outdoorAvg.toFixed(1)}°C · max ${(p.end.outdoorMax ?? p.end.outdoorAvg).toFixed(1)}°C`
            : settings.location ? 'pending' : 'set location'}
        </dd>
        {p.reset && (<><dt>Meter</dt><dd>reset before this reading</dd></>)}
      </dl>
      {p.end.note && <p style={{ marginTop: 10 }}>{p.end.note}</p>}
      <button className="btn block" style={{ marginTop: 12 }} onClick={() => onEdit(p.end)}>Edit closing reading</button>
    </div>
  );
}

function DeleteButton({ id }: { id: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button className="btn danger" onClick={() => (armed ? void deleteReading(id) : setArmed(true))}>
      {armed ? 'Tap to confirm' : 'Delete'}
    </button>
  );
}
