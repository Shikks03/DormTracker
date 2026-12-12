import { useMemo } from 'react';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Bar, Scatter } from 'react-chartjs-2';
import { dateKey } from '../domain/dates';
import { computeFindings, type ChartSpec } from '../domain/findings';
import { formatMoney } from '../domain/money';
import { describeExclusions, type Exclusion, type Observation } from '../domain/observations';
import type { Period } from '../domain/periods';
import type { AcSession, Settings } from '../domain/types';
import { EstimateCard } from './EstimateCard';

ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Tooltip);

interface Props {
  periods: Period[];
  observations: Observation[];
  excluded: Exclusion[];
  sessions: AcSession[];
  settings: Settings;
  now: number;
}

export function FindingsView({ periods, observations, excluded, sessions, settings, now }: Props) {
  const findings = useMemo(
    () => computeFindings(periods, observations, { pricePerKWh: settings.pricePerKWh, currency: settings.currency, today: dateKey(new Date()) }),
    [periods, observations, settings.pricePerKWh, settings.currency],
  );
  const nights = periods.reduce((a, p) => a + p.nights, 0);
  const kWh = periods.reduce((a, p) => a + p.kWh, 0);
  const leftOut = describeExclusions(excluded);

  return (
    <div>
      <h1>Findings</h1>
      <EstimateCard observations={observations} sessions={sessions} settings={settings} now={now} />
      <div className="stats">
        <div className="stat"><small>Nights logged</small><b>{nights}</b></div>
        <div className="stat"><small>Avg / night</small><b>{nights ? `${(kWh / nights).toFixed(2)} kWh` : '—'}</b></div>
        <div className="stat"><small>Total</small><b>{settings.pricePerKWh > 0 ? formatMoney(kWh * settings.pricePerKWh, settings.currency) : `${kWh.toFixed(1)} kWh`}</b></div>
      </div>
      {leftOut && <p className="muted">{leftOut}. They don't count toward hours, settings and outdoor heat.</p>}
      {findings.length === 0 && (
        <div className="empty">
          Findings appear as data builds up: 3 readings with AC times for the cost per hour, 3 at each setting to compare settings, and 5 with outdoor temperatures for the heat trend.
          {!settings.location && <><br />Set your location in Settings to get outdoor temperatures.</>}
        </div>
      )}
      {findings.map((f) => (
        <div key={f.id} className="card finding">
          <h2>{f.title}</h2>
          <p>{f.text}</p>
          {f.chart && <FindingChart spec={f.chart} />}
          <div className="basis">Based on {f.basis} night{f.basis === 1 ? '' : 's'}</div>
        </div>
      ))}
    </div>
  );
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function FindingChart({ spec }: { spec: ChartSpec }) {
  const accent = cssVar('--accent', '#0f766e');
  const muted = cssVar('--muted', '#5b6577');
  const grid = cssVar('--border', '#dde2ea');

  if (spec.kind === 'bar') {
    return (
      <div className="chart">
        <Bar
          data={{ labels: spec.labels, datasets: [{ data: spec.values, backgroundColor: accent, borderRadius: 6 }] }}
          options={{
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { ticks: { color: muted }, grid: { display: false } },
              y: { beginAtZero: true, ticks: { color: muted }, grid: { color: grid }, title: { display: true, text: spec.yLabel, color: muted } },
            },
          }}
        />
      </div>
    );
  }

  const xs = spec.points.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const lineAt = (x: number) => ({ x, y: spec.line.intercept + spec.line.slope * x });
  return (
    <>
    <div className="chart">
      <Scatter
        data={{
          datasets: [
            { data: spec.points, backgroundColor: accent, pointRadius: 5 },
            { data: [lineAt(x0), lineAt(x1)], showLine: true, borderColor: muted, borderDash: [4, 4], pointRadius: 0 },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { type: 'linear', ticks: { color: muted }, grid: { color: grid }, title: { display: true, text: spec.xLabel, color: muted } },
            y: { ticks: { color: muted }, grid: { color: grid }, title: { display: true, text: spec.yLabel, color: muted } },
          },
        }}
      />
    </div>
    {spec.note && <p className="muted" style={{ fontSize: '0.8rem', margin: '4px 0 0' }}>{spec.note}</p>}
    </>
  );
}
