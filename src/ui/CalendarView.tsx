import { useMemo, useState } from 'react';
import { addMonths, dateKey, daysInMonth, monthOf, parseKey } from '../domain/dates';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { periodsByDate, type Period } from '../domain/periods';
import { ribbonSegments } from '../domain/ribbons';
import { periodSetpoint } from '../domain/sessions';
import type { AcSession, Reading, Settings } from '../domain/types';
import { AcCard } from './AcCard';
import { DaySheet } from './DaySheet';

interface Props {
  readings: Reading[];
  periods: Period[];
  sessions: AcSession[];
  observations: Observation[];
  settings: Settings;
  now: number;
  onEdit: (r: Reading) => void;
  onAdd: (date: string) => void;
}

// 2024-01-01 was a Monday.
const DOW = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));

export function CalendarView({ readings, periods, sessions, observations, settings, now, onEdit, onAdd }: Props) {
  const today = dateKey(new Date());
  const [month, setMonth] = useState(monthOf(today));
  const [open, setOpen] = useState<string | null>(null);

  const byDate = useMemo(() => periodsByDate(periods), [periods]);
  const share = useMemo(() => {
    const m = new Map<string, number>();
    for (const [d, ps] of byDate) m.set(d, ps.reduce((a, p) => a + p.kWh / p.nights, 0));
    return m;
  }, [byDate]);
  const readingDates = useMemo(() => new Set(readings.map((r) => dateKey(new Date(r.takenAt)))), [readings]);

  const first = parseKey(`${month}-01`);
  const lead = (first.getDay() + 6) % 7;
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const ribbons = useMemo(() => ribbonSegments(periods, month), [periods, month]);
  const used = days.filter((d) => share.has(d));
  const total = used.reduce((a, d) => a + (share.get(d) ?? 0), 0);
  const avg = used.length ? total / used.length : 0;

  return (
    <>
      <AcCard sessions={sessions} readings={readings} observations={observations} settings={settings} now={now} />
      <div className="cal-head">
        <button className="btn icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <h1>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h1>
        <button className="btn icon" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button>
      </div>
      <div className="stats">
        <div className="stat"><small>This month</small><b>{total.toFixed(2)} kWh</b></div>
        <div className="stat"><small>Avg / night</small><b>{avg.toFixed(2)} kWh</b></div>
        <div className="stat"><small>Cost</small><b>{settings.pricePerKWh > 0 ? formatMoney(total * settings.pricePerKWh, settings.currency) : '—'}</b></div>
      </div>
      <div className="cal-grid">
        {DOW.map((d, i) => <div key={i} className="cal-dow" style={{ gridRow: 1, gridColumn: i + 1 }}>{d}</div>)}
        {days.map((d, i) => {
          const v = share.get(d);
          const ps = byDate.get(d) ?? [];
          const sp = ps.map((p) => periodSetpoint(p, sessions)).find((x) => x !== null);
          const cls = ['cal-cell', d === today && 'today'].filter(Boolean).join(' ');
          const pos = lead + i;
          const label = `${d}${v !== undefined ? `, ${v.toFixed(2)} kWh` : ''}`;
          return (
            <button key={d} className={cls} style={{ gridRow: Math.floor(pos / 7) + 2, gridColumn: (pos % 7) + 1 }} onClick={() => setOpen(d)} aria-label={label}>
              <span className="top">
                <span className="d">{Number(d.slice(8))}</span>
                <span className="sp">{sp != null ? `${sp}°` : ''}</span>
              </span>
              {v !== undefined ? <span className="k">{v.toFixed(2)}</span> : readingDates.has(d) ? <span className="dot" /> : <span />}
            </button>
          );
        })}
        {ribbons.map((s) => {
          const c0 = Math.floor(s.x0 + 1e-9);
          const c1 = Math.ceil(s.x1 - 1e-9) - 1;
          const span = c1 - c0 + 1;
          const wide = s.x1 - s.x0 >= 2;
          const cls = ['ribbon', s.nights > 1 && 'multi', !s.capStart && 'cont-start', !s.capEnd && 'cont-end'].filter(Boolean).join(' ');
          const label = `${s.nights > 1 ? `${s.nights} nights` : 'Night'} ending ${s.endDate}: ${s.kWh.toFixed(2)} kWh`;
          return (
            <div key={`${s.id}-${s.row}`} className="ribbon-slot" style={{ gridRow: s.row + 2, gridColumn: `${c0 + 1} / ${c1 + 2}` }}>
              <button
                className={cls}
                style={{ left: `${((s.x0 - c0) / span) * 100}%`, width: `${((s.x1 - s.x0) / span) * 100}%`, height: 12 + s.t * 12 }}
                onClick={() => setOpen(s.endDate)}
                aria-label={label}
              >
                <span>{s.capStart ? '☾' : ''}</span>
                {wide && s.nights > 1 && <span className="n">{s.nights} nights</span>}
                <span>{s.capEnd ? '☀' : ''}</span>
              </button>
            </div>
          );
        })}
      </div>
      {readings.length === 0 && (
        <div className="empty">
          No readings yet. Tap <b>Add</b> to photograph the meter.
          <br />
          The first photo sets the starting point; usage appears from the second.
        </div>
      )}
      {readings.length === 1 && <div className="empty">Starting point saved. Take the next photo tomorrow to see your first night.</div>}
      {open && (
        <DaySheet
          date={open}
          periods={byDate.get(open) ?? []}
          readings={readings.filter((r) => dateKey(new Date(r.takenAt)) === open)}
          allReadings={readings}
          sessions={sessions}
          settings={settings}
          onAdd={() => onAdd(open)}
          onClose={() => setOpen(null)}
          onEdit={(r) => {
            setOpen(null);
            onEdit(r);
          }}
        />
      )}
    </>
  );
}
