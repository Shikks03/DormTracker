import { useMemo, useState } from 'react';
import { addMonths, dateKey, daysInMonth, monthOf, parseKey } from '../domain/dates';
import { formatMoney } from '../domain/money';
import { periodsByDate, type Period } from '../domain/periods';
import type { Reading, Settings } from '../domain/types';
import { DaySheet } from './DaySheet';

interface Props {
  readings: Reading[];
  periods: Period[];
  settings: Settings;
  onEdit: (r: Reading) => void;
}

// 2024-01-01 was a Monday.
const DOW = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));

export function CalendarView({ readings, periods, settings, onEdit }: Props) {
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
  const values = [...share.values()];
  const lo = Math.min(...values);
  const hi = Math.max(...values);

  const first = parseKey(`${month}-01`);
  const lead = (first.getDay() + 6) % 7;
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const used = days.filter((d) => share.has(d));
  const total = used.reduce((a, d) => a + (share.get(d) ?? 0), 0);
  const avg = used.length ? total / used.length : 0;

  return (
    <>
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
        {DOW.map((d, i) => <div key={i} className="cal-dow">{d}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`lead${i}`} />)}
        {days.map((d) => {
          const v = share.get(d);
          const ps = byDate.get(d) ?? [];
          const t = v === undefined ? 0 : hi > lo ? (v - lo) / (hi - lo) : 0.5;
          const sp = ps.find((p) => p.end.acSetpoint !== null)?.end.acSetpoint;
          const cls = ['cal-cell', d === today && 'today', ps.some((p) => p.nights > 1) && 'span'].filter(Boolean).join(' ');
          const style = v === undefined ? undefined : { background: `color-mix(in srgb, var(--heat-hi) ${Math.round(12 + t * 68)}%, var(--heat-lo))` };
          const label = `${d}${v !== undefined ? `, ${v.toFixed(2)} kWh` : ''}`;
          return (
            <button key={d} className={cls} style={style} onClick={() => setOpen(d)} aria-label={label}>
              <span className="d">{Number(d.slice(8))}</span>
              {v !== undefined ? <span className="k">{v.toFixed(2)}</span> : readingDates.has(d) ? <span className="dot" /> : <span />}
              <span className="sp">{sp != null ? `${sp}°` : ''}</span>
            </button>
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
          settings={settings}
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
