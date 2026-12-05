import { useEffect, useState } from 'react';
import { deleteReading } from '../data/db';
import { acHours } from '../domain/acHours';
import { formatDateTime, parseKey } from '../domain/dates';
import { formatMoney } from '../domain/money';
import type { Period } from '../domain/periods';
import type { Reading, Settings } from '../domain/types';
import { useObjectUrl } from './useObjectUrl';

interface Props {
  date: string;
  periods: Period[];
  readings: Reading[];
  settings: Settings;
  onClose: () => void;
  onAdd: () => void;
  onEdit: (r: Reading) => void;
}

export function DaySheet({ date, periods, readings, settings, onClose, onAdd, onEdit }: Props) {
  const title = parseKey(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 className="grow" style={{ margin: 0 }}>{title}</h2>
          <button className="btn icon" onClick={onClose} aria-label="Close">×</button>
        </div>
        <button className="btn primary block" style={{ marginBottom: 12 }} onClick={onAdd}>+ Add reading</button>
        {periods.length === 0 && <p className="muted">No usage period covers this date.</p>}
        {periods.map((p) => (
          <PeriodCard key={p.id} p={p} settings={settings} onEdit={onEdit} />
        ))}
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
  );
}

function PeriodCard({ p, settings, onEdit }: { p: Period; settings: Settings; onEdit: (r: Reading) => void }) {
  const thumb = useObjectUrl(p.end.photoThumb);
  const hours = acHours(p.end.acFrom, p.end.acUntil);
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
        <dd>{p.end.acSetpoint !== null ? `${p.end.acSetpoint}°C` : '—'}</dd>
        {hours !== null && (
          <>
            <dt>AC on</dt>
            <dd>{p.end.acFrom} → {p.end.acUntil} · {hours.toFixed(2)} h{p.nights > 1 ? '/night' : ''}</dd>
            <dt>kWh / AC hour</dt>
            <dd>{(p.perNight / hours).toFixed(3)}</dd>
          </>
        )}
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
