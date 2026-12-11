import { formatDateTime, formatTime } from '../domain/dates';
import type { AcSession } from '../domain/types';

export function SessionRow({ session: s, onEdit }: { session: AcSession; onEdit: () => void }) {
  const hours = s.endAt ? (Date.parse(s.endAt) - Date.parse(s.startAt)) / 3_600_000 : null;
  const detail = [
    hours !== null && `${hours.toFixed(1)} h`,
    s.setpoint !== null ? `${s.setpoint}°C` : 'no setting',
    s.outdoorAvg !== null && `${s.outdoorAvg.toFixed(1)}°C outside`,
  ].filter(Boolean).join(' · ');
  return (
    <div className="reading-row">
      <div className="grow">
        <div>{formatDateTime(s.startAt)} → {s.endAt ? (hours !== null && hours >= 24 ? formatDateTime : formatTime)(s.endAt) : 'still on'}</div>
        <small className="muted">{detail}</small>
      </div>
      <button className="btn" aria-label={`Edit AC time ${formatDateTime(s.startAt)}`} onClick={onEdit}>Edit</button>
    </div>
  );
}
