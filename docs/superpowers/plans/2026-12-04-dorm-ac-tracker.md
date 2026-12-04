# Dorm AC Submeter Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Shell safety (copy into every subagent brief):** Run commands in the foreground by default. Never feed a program an empty heredoc, and never run bare `python`, `python -` or `python -i`. Give tests and builds a timeout. Background only a dev server, log it to a file, and stop it when done.

**Goal:** Build a phone-first PWA that reads a plug-in energy submeter's LCD from a photo
with on-device OCR, logs daily readings with the AC setting and outdoor temperature, and
shows per-night usage on a calendar plus data-driven findings.

**Architecture:** A static Vite + React + TypeScript app hosted on Vercel, with no backend.
Pure domain logic (periods, findings, stats) and a custom seven-segment OCR (threshold → components →
segment decoder → majority vote) are plain TypeScript, fully unit-tested in Node. The browser-only
parts are a canvas adapter, Dexie/IndexedDB storage, Open-Meteo fetches and React screens.
Periods and findings are derived from readings on every render and never stored.

**Tech Stack:** Vite 6, React 18.3, TypeScript 5, vite-plugin-pwa, Dexie 4 + dexie-react-hooks,
Chart.js 4 + react-chartjs-2, Vitest 3, fake-indexeddb (tests), sharp (tests and icon script).

**Spec:** `docs/superpowers/specs/2026-12-03-dorm-ac-tracker-design.md`.
**Deviation from spec (fix spec in Task 1):** night assignment uses a 03:00 anchor rule instead
of the noon rule. The noon rule gave evening "before use" readings the wrong night.

---

## File map

```
package.json, tsconfig.json, vite.config.ts, index.html, vercel.json
scripts/make-icons.mjs                 generates PWA icons into public/
src/main.tsx                           React entry
src/App.tsx                            shell: tabs, data hooks, backup banner, weather sync trigger
src/styles.css                         design tokens + all styles
src/domain/types.ts                    Reading, Settings, Crop, GeoLocation, DEFAULT_SETTINGS
src/domain/dates.ts                    local date keys, night anchoring, datetime-local helpers
src/domain/stats.ts                    round, mean, linearRegression
src/domain/money.ts                    formatMoney
src/domain/periods.ts                  readings -> Period[] (+ periodsByDate, previousReading)
src/domain/findings.ts                 Period[] -> Finding[]
src/ocr/threshold.ts                   GrayImage type, adaptiveThreshold
src/ocr/components.ts                  connected components
src/ocr/segments.ts                    decodeSevenSegment
src/ocr/vote.ts                        readMeter (multi-angle majority vote)
src/ocr/parse.ts                       parseMeterText, checkPlausibility
src/ocr/canvas.ts                      browser adapter: loadPhoto, rotateCanvas, grayCrop, inkToCanvas, thumbnail
src/data/db.ts                         Dexie schema + accessors
src/data/hooks.ts                      useReadings, useSettings
src/data/weather.ts                    Open-Meteo: summarizeHourly, buildWeatherUrl, fetchPeriodTemps, geocode
src/data/weatherSync.ts                fillMissingTemps
src/data/backup.ts                     export/import JSON, backup reminder
src/ui/TabBar.tsx, CalendarView.tsx, DaySheet.tsx, FindingsView.tsx, SettingsView.tsx, useObjectUrl.ts
src/ui/add/AddReading.tsx, CropStep.tsx, ConfirmStep.tsx
tests/fixtures/meter-5688.jpg          sample photo (expected 5.688)
tests/helpers/sharpGray.ts             Node stand-in for canvas grayCrop
tests/ocr-fixture.test.ts              acceptance test on the real photo
src/**/*.test.ts                       unit tests next to code
```

---

### Task 1: Scaffold project, fix spec rule

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `vercel.json`, `scripts/make-icons.mjs`, `src/main.tsx`, `src/App.tsx`
- Modify: `docs/superpowers/specs/2026-12-03-dorm-ac-tracker-design.md` (night assignment bullet)

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "dorm-ac-tracker",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "icons": "node scripts/make-icons.mjs"
  }
}
```

- [ ] **Step 2: Install dependencies**

```bash
npm i react@18.3.1 react-dom@18.3.1 dexie@^4 dexie-react-hooks@^1 chart.js@^4 react-chartjs-2@^5
npm i -D vite@^6 @vitejs/plugin-react@^4 vite-plugin-pwa@^1 typescript@~5.6 vitest@^3 @types/react@^18 @types/react-dom@^18 @types/node@^22 fake-indexeddb@^6 sharp@^0.34
```

- [ ] **Step 3: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "noEmit": true,
    "types": ["vite/client", "node"]
  },
  "include": ["src", "tests", "vite.config.ts"]
}
```

- [ ] **Step 4: Write `vite.config.ts`**

```ts
/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'AC Meter Log',
        short_name: 'AC Log',
        description: 'Track dorm AC electricity from submeter photos',
        theme_color: '#0b1220',
        background_color: '#0b1220',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png}'] },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
});
```

- [ ] **Step 5: Write `index.html`, `vercel.json`, minimal `src/main.tsx` + `src/App.tsx`**

`index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#0b1220" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <link rel="icon" href="/icon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <title>AC Meter Log</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`vercel.json`:
```json
{
  "framework": "vite",
  "buildCommand": "npm run build",
  "outputDirectory": "dist"
}
```

`src/main.tsx`:
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

`src/App.tsx` (temporary, replaced in Task 13):
```tsx
export default function App() {
  return <div className="app">AC Meter Log</div>;
}
```

`src/styles.css` (temporary, replaced in Task 13):
```css
body { margin: 0; font-family: system-ui, sans-serif; }
```

- [ ] **Step 6: Write `scripts/make-icons.mjs` and run it**

```js
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="112" fill="#0b1220"/>
<path d="M286 64 140 288h96l-30 160 166-232h-100z" fill="#2dd4bf"/>
</svg>`;

mkdirSync('public', { recursive: true });
writeFileSync('public/icon.svg', svg);
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/${name}`);
}
console.log('icons written');
```

Run: `npm run icons`
Expected: `icons written`, and `public/` contains `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`.

- [ ] **Step 7: Fix the spec's night assignment rule**

In the spec's "Calculation rules" section, replace the **Night assignment** and **Gaps** bullets with:

```markdown
- **Night assignment (03:00 anchor):** night *D* is the night from the evening of *D* to the morning
  of *D+1*. Its anchor is 03:00 on *D+1*. A period covers every night whose anchor falls in
  `(start, end]`. This works for morning "after use" readings and evening "before use"
  readings alike. If no anchor falls inside (both readings on the same day), the period is
  daytime use, attributed to the date of the closing reading and counted as 1.
- **Gaps:** `nights = max(1, number of anchors)`. The period's `dates` lists every covered night,
  and `nightDate` is the last one. Averages use `kWh / nights` per night. A date can have more
  than one period (e.g. day use plus night use), so the calendar sums their per-night shares.
```

- [ ] **Step 8: Verify build and test runner start**

Run: `npx vite build` (timeout 120 s)
Expected: build succeeds; `dist/manifest.webmanifest` and `dist/sw.js` exist.
Run: `npx vitest run --passWithNoTests` (timeout 60 s)
Expected: exits 0.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "chore: scaffold Vite React TS PWA; fix spec night-assignment rule"
```

---

### Task 2: Domain types and date helpers

**Files:**
- Create: `src/domain/types.ts`, `src/domain/dates.ts`
- Test: `src/domain/dates.test.ts`

- [ ] **Step 1: Write `src/domain/types.ts`**

```ts
export interface Reading {
  id: string;
  takenAt: string; // ISO timestamp
  kWh: number; // cumulative meter value
  acSetpoint: number | null; // °C
  outdoorAvg: number | null; // °C over the period this reading closes
  outdoorMax: number | null;
  photoThumb: Blob | null;
  note: string;
  isReset: boolean; // meter was reset before this reading
}

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
} // normalized 0..1 to the rotated photo

export interface GeoLocation {
  lat: number;
  lon: number;
  label: string;
}

export interface Settings {
  pricePerKWh: number;
  currency: string;
  location: GeoLocation | null;
  ocr: { angle: number; crop: Crop };
  lastBackupAt: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  pricePerKWh: 0,
  currency: 'USD',
  location: null,
  ocr: { angle: 0, crop: { x: 0.25, y: 0.35, w: 0.5, h: 0.15 } },
  lastBackupAt: null,
};
```

- [ ] **Step 2: Write the failing test `src/domain/dates.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { addDays, addMonths, dateKey, daysInMonth, fromLocalInput, nightsBetween, toLocalInput } from './dates';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

describe('dates', () => {
  it('formats local date keys', () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('counts days in month and adds months', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });

  it('morning-to-morning covers the previous night', () => {
    expect(nightsBetween(at(2026, 12, 3, 8), at(2026, 12, 4, 8, 1))).toEqual(['2026-12-03']);
  });

  it('evening-to-evening covers the night of the first evening', () => {
    expect(nightsBetween(at(2026, 12, 3, 21), at(2026, 12, 4, 21))).toEqual(['2026-12-03']);
  });

  it('skipped days cover several nights', () => {
    expect(nightsBetween(at(2026, 12, 1, 8), at(2026, 12, 4, 8))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('same-day readings cover no night', () => {
    expect(nightsBetween(at(2026, 12, 3, 8), at(2026, 12, 3, 20))).toEqual([]);
  });

  it('includes an anchor exactly at the end time', () => {
    expect(nightsBetween(at(2026, 12, 3, 20), at(2026, 12, 4, 3))).toEqual(['2026-12-03']);
  });

  it('round-trips datetime-local values', () => {
    const iso = at(2026, 12, 4, 8, 1);
    expect(toLocalInput(iso)).toBe('2026-12-04T08:01');
    expect(fromLocalInput('2026-12-04T08:01')).toBe(iso);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/domain/dates.test.ts`
Expected: FAIL. Cannot resolve `./dates`.

- [ ] **Step 4: Write `src/domain/dates.ts`**

```ts
const pad = (n: number) => String(n).padStart(2, '0');

export const NIGHT_ANCHOR_HOUR = 3;

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function monthOf(key: string): string {
  return key.slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** Night D runs from the evening of D to the morning of D+1; its anchor is 03:00 on D+1.
 *  Returns the night keys whose anchor lies in (start, end]. */
export function nightsBetween(startISO: string, endISO: string): string[] {
  const s = new Date(startISO);
  const e = new Date(endISO);
  const anchor = new Date(s.getFullYear(), s.getMonth(), s.getDate(), NIGHT_ANCHOR_HOUR);
  if (anchor <= s) anchor.setDate(anchor.getDate() + 1);
  const out: string[] = [];
  while (anchor <= e) {
    out.push(addDays(dateKey(anchor), -1));
    anchor.setDate(anchor.getDate() + 1);
  }
  return out;
}

export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

export function formatShort(key: string): string {
  return parseKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/domain/dates.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 6: Commit**

```bash
git add src/domain
git commit -m "feat(domain): reading/settings types and date helpers with 03:00 night anchor"
```

---

### Task 3: Stats and money helpers

**Files:**
- Create: `src/domain/stats.ts`, `src/domain/money.ts`
- Test: `src/domain/stats.test.ts`

- [ ] **Step 1: Write the failing test `src/domain/stats.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { linearRegression, mean, round } from './stats';
import { formatMoney } from './money';

describe('stats', () => {
  it('rounds to 3 decimals by default', () => {
    expect(round(0.68800000001)).toBe(0.688);
    expect(round(1.23456, 2)).toBe(1.23);
  });

  it('computes mean', () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(mean([])).toBeNaN();
  });

  it('fits a perfect line', () => {
    const r = linearRegression([{ x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }]);
    expect(r.slope).toBeCloseTo(2);
    expect(r.intercept).toBeCloseTo(1);
    expect(r.r2).toBeCloseTo(1);
  });

  it('returns zero slope and r2 for constant x', () => {
    const r = linearRegression([{ x: 1, y: 3 }, { x: 1, y: 5 }]);
    expect(r.slope).toBe(0);
    expect(r.r2).toBe(0);
  });
});

describe('money', () => {
  it('formats a valid currency', () => {
    expect(formatMoney(12.5, 'USD')).toContain('12.50');
  });

  it('falls back for an invalid currency code', () => {
    expect(formatMoney(12.5, 'NOPE')).toBe('12.50 NOPE');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/domain/stats.test.ts`
Expected: FAIL. Cannot resolve `./stats`.

- [ ] **Step 3: Write `src/domain/stats.ts` and `src/domain/money.ts`**

`src/domain/stats.ts`:
```ts
export function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export interface Regression {
  slope: number;
  intercept: number;
  r2: number;
}

export function linearRegression(points: { x: number; y: number }[]): Regression {
  const mx = mean(points.map((p) => p.x));
  const my = mean(points.map((p) => p.y));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of points) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const r2 = sxx === 0 || syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  return { slope, intercept, r2 };
}
```

`src/domain/money.ts`:
```ts
export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/domain/stats.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain
git commit -m "feat(domain): stats (round, mean, regression) and money formatting"
```

---

### Task 4: Usage periods

**Files:**
- Create: `src/domain/periods.ts`
- Test: `src/domain/periods.test.ts`

- [ ] **Step 1: Write the failing test `src/domain/periods.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { buildPeriods, periodsByDate, previousReading } from './periods';
import type { Reading } from './types';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const R = (id: string, takenAt: string, kWh: number, extra: Partial<Reading> = {}): Reading => ({
  id, takenAt, kWh, acSetpoint: null, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false, ...extra,
});

describe('buildPeriods', () => {
  it('returns nothing for zero or one reading', () => {
    expect(buildPeriods([])).toEqual([]);
    expect(buildPeriods([R('a', at(2026, 12, 3, 8), 5)])).toEqual([]);
  });

  it('computes the delta between consecutive readings', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 5.688)]);
    expect(p.id).toBe('b');
    expect(p.kWh).toBe(0.688);
    expect(p.hours).toBe(24);
    expect(p.nights).toBe(1);
    expect(p.perNight).toBe(0.688);
    expect(p.dates).toEqual(['2026-12-03']);
    expect(p.nightDate).toBe('2026-12-03');
    expect(p.reset).toBe(false);
  });

  it('sorts unsorted input by time', () => {
    const ps = buildPeriods([R('c', at(2026, 12, 5, 8), 7), R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6)]);
    expect(ps.map((p) => p.id)).toEqual(['b', 'c']);
  });

  it('treats a drop as a meter reset', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5.688), R('b', at(2026, 12, 4, 8), 1.2)]);
    expect(p.kWh).toBe(1.2);
    expect(p.reset).toBe(true);
  });

  it('honours an explicit reset flag', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6, { isReset: true })]);
    expect(p.kWh).toBe(6);
    expect(p.reset).toBe(true);
  });

  it('spreads skipped days over several nights', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 1, 8), 5), R('b', at(2026, 12, 4, 8), 8)]);
    expect(p.nights).toBe(3);
    expect(p.perNight).toBe(1);
    expect(p.dates).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(p.nightDate).toBe('2026-12-03');
  });

  it('attributes same-day daytime use to that date', () => {
    const [p] = buildPeriods([R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 3, 20), 5.5)]);
    expect(p.dates).toEqual(['2026-12-03']);
    expect(p.nights).toBe(1);
  });
});

describe('periodsByDate', () => {
  it('maps each covered date to its periods, allowing several per date', () => {
    const ps = buildPeriods([
      R('a', at(2026, 12, 3, 8), 5),
      R('b', at(2026, 12, 3, 20), 5.5),
      R('c', at(2026, 12, 4, 8), 6),
    ]);
    const m = periodsByDate(ps);
    expect(m.get('2026-12-03')?.map((p) => p.id)).toEqual(['b', 'c']);
  });
});

describe('previousReading', () => {
  it('finds the latest reading before a time, skipping an excluded id', () => {
    const rs = [R('a', at(2026, 12, 3, 8), 5), R('b', at(2026, 12, 4, 8), 6), R('c', at(2026, 12, 5, 8), 7)];
    expect(previousReading(rs, at(2026, 12, 4, 20))?.id).toBe('b');
    expect(previousReading(rs, at(2026, 12, 4, 20), 'b')?.id).toBe('a');
    expect(previousReading(rs, at(2026, 12, 1, 8))).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/domain/periods.test.ts`
Expected: FAIL. Cannot resolve `./periods`.

- [ ] **Step 3: Write `src/domain/periods.ts`**

```ts
import type { Reading } from './types';
import { dateKey, nightsBetween } from './dates';
import { round } from './stats';

export interface Period {
  id: string; // id of the closing reading
  start: Reading;
  end: Reading;
  kWh: number;
  hours: number;
  nights: number;
  perNight: number;
  nightDate: string; // last covered date
  dates: string[]; // every covered date
  reset: boolean;
}

const time = (r: Reading) => Date.parse(r.takenAt);

export function sortReadings(readings: Reading[]): Reading[] {
  return [...readings].sort((a, b) => time(a) - time(b));
}

export function buildPeriods(readings: Reading[]): Period[] {
  const sorted = sortReadings(readings);
  const out: Period[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const start = sorted[i - 1];
    const end = sorted[i];
    const reset = end.isReset || end.kWh < start.kWh;
    const kWh = round(reset ? end.kWh : end.kWh - start.kWh);
    const covered = nightsBetween(start.takenAt, end.takenAt);
    const dates = covered.length ? covered : [dateKey(new Date(end.takenAt))];
    const nights = dates.length;
    out.push({
      id: end.id,
      start,
      end,
      kWh,
      hours: round((time(end) - time(start)) / 3_600_000, 2),
      nights,
      perNight: round(kWh / nights),
      nightDate: dates[dates.length - 1],
      dates,
      reset,
    });
  }
  return out;
}

export function periodsByDate(periods: Period[]): Map<string, Period[]> {
  const m = new Map<string, Period[]>();
  for (const p of periods) for (const d of p.dates) m.set(d, [...(m.get(d) ?? []), p]);
  return m;
}

export function previousReading(readings: Reading[], takenAt: string, excludeId?: string): Reading | null {
  const t = Date.parse(takenAt);
  let best: Reading | null = null;
  for (const r of readings) {
    if (r.id === excludeId) continue;
    const rt = time(r);
    if (rt < t && (!best || rt > time(best))) best = r;
  }
  return best;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/domain/periods.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain
git commit -m "feat(domain): build usage periods with resets, multi-night gaps, day use"
```

---

### Task 5: Findings

**Files:**
- Create: `src/domain/findings.ts`
- Test: `src/domain/findings.test.ts`

- [ ] **Step 1: Write the failing test `src/domain/findings.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { computeFindings, costFinding, extremes, heatEffect, setpointByHeat, setpointComparison, trend } from './findings';
import type { Period } from './periods';
import type { Reading } from './types';

let n = 0;
function P(o: { kWh: number; nights?: number; sp?: number | null; out?: number | null; date?: string }): Period {
  const nights = o.nights ?? 1;
  const end: Reading = {
    id: `r${++n}`, takenAt: '2026-12-04T00:00:00.000Z', kWh: 0, acSetpoint: o.sp ?? null, outdoorAvg: o.out ?? null,
    outdoorMax: o.out ?? null, photoThumb: null, note: '', isReset: false,
  };
  const date = o.date ?? '2026-12-03';
  return { id: end.id, start: end, end, kWh: o.kWh, hours: 24 * nights, nights, perNight: o.kWh / nights, nightDate: date, dates: [date], reset: false };
}

describe('setpointComparison', () => {
  it('is hidden until two setpoints each have 3 nights', () => {
    expect(setpointComparison([P({ kWh: 2, sp: 24 }), P({ kWh: 3, sp: 22 })])).toBeNull();
  });

  it('compares the cheapest and most expensive setpoint', () => {
    const ps = [24, 24, 24].map(() => P({ kWh: 1.5, sp: 24 })).concat([22, 22, 22].map(() => P({ kWh: 2, sp: 22 })));
    const f = setpointComparison(ps)!;
    expect(f.text).toBe('Nights at 24°C used 25% less than at 22°C (1.50 vs 2.00 kWh/night).');
    expect(f.basis).toBe(6);
    expect(f.chart).toEqual({ kind: 'bar', labels: ['22°C', '24°C'], values: [2, 1.5], yLabel: 'kWh / night' });
  });

  it('weights multi-night periods by nights', () => {
    const ps = [P({ kWh: 3, nights: 3, sp: 24 }), P({ kWh: 6, nights: 3, sp: 22 })];
    expect(setpointComparison(ps)!.text).toContain('(1.00 vs 2.00 kWh/night)');
  });
});

describe('heatEffect', () => {
  it('needs 5 nights with outdoor temps', () => {
    expect(heatEffect([1, 2, 3, 4].map((i) => P({ kWh: i, out: 25 + i })))).toBeNull();
  });

  it('reports slope and strength', () => {
    const f = heatEffect([0, 1, 2, 3, 4].map((i) => P({ kWh: 1 + 0.2 * i, out: 26 + i })))!;
    expect(f.text).toBe('Each +1°C outside adds about 0.20 kWh per night (strong link, R² 1.00).');
    expect(f.chart?.kind).toBe('scatter');
  });
});

describe('setpointByHeat', () => {
  it('compares setpoints within the same outdoor band', () => {
    const ps = [P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 1, sp: 25, out: 30.5 }), P({ kWh: 2, sp: 22, out: 29.6 }), P({ kWh: 2, sp: 22, out: 30.2 })];
    expect(setpointByHeat(ps)!.text).toBe('Around 30°C outside, 25°C used 50% less than 22°C.');
  });

  it('is null when no band has two setpoints with 2+ periods', () => {
    expect(setpointByHeat([P({ kWh: 1, sp: 25, out: 30 }), P({ kWh: 2, sp: 22, out: 36 })])).toBeNull();
  });
});

describe('trend', () => {
  it('compares this week to last week', () => {
    const ps = [
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => P({ kWh: 1, date: d })),
      ...['2026-11-24', '2026-11-25', '2026-11-26'].map((d) => P({ kWh: 2, date: d })),
    ];
    const f = trend(ps, '2026-12-03')!;
    expect(f.text).toContain('This week averaged 1.00 kWh/night, 50% less than last week.');
  });

  it('is null without enough nights', () => {
    expect(trend([P({ kWh: 1, date: '2026-12-03' })], '2026-12-03')).toBeNull();
  });
});

describe('extremes', () => {
  it('names best and worst nights', () => {
    const f = extremes([P({ kWh: 1, sp: 25 }), P({ kWh: 3, sp: 20, out: 31 }), P({ kWh: 2 })])!;
    expect(f.text).toMatch(/^Best: .*1\.00 kWh, AC 25°C\)\. Worst: .*3\.00 kWh, AC 20°C, 31\.0°C outside\)\.$/);
  });
});

describe('costFinding', () => {
  it('is null without a price', () => {
    expect(costFinding([P({ kWh: 1 })], { pricePerKWh: 0, currency: 'USD', today: '2026-12-03' })).toBeNull();
  });

  it('projects month-end cost from the per-night average', () => {
    const f = costFinding([P({ kWh: 2, date: '2026-12-01' }), P({ kWh: 2, date: '2026-12-02' })], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })!;
    expect(f.text).toContain('40.00'); // month to date: 4 kWh × 10
    expect(f.text).toContain('620.00'); // 2 kWh/night × 31 days × 10
  });
});

describe('computeFindings', () => {
  it('returns only findings that have enough data', () => {
    expect(computeFindings([], { pricePerKWh: 10, currency: 'USD', today: '2026-12-03' })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/domain/findings.test.ts`
Expected: FAIL. Cannot resolve `./findings`.

- [ ] **Step 3: Write `src/domain/findings.ts`**

```ts
import type { Period } from './periods';
import { linearRegression, round } from './stats';
import { addDays, addMonths, daysInMonth, formatShort, monthOf, parseKey } from './dates';
import { formatMoney } from './money';

export type ChartSpec =
  | { kind: 'bar'; labels: string[]; values: number[]; yLabel: string }
  | { kind: 'scatter'; points: { x: number; y: number }[]; line: { slope: number; intercept: number }; xLabel: string; yLabel: string };

export interface Finding {
  id: string;
  title: string;
  text: string;
  basis: number; // nights the finding is based on
  chart?: ChartSpec;
}

export interface FindingOptions {
  pricePerKWh: number;
  currency: string;
  today: string; // YYYY-MM-DD
}

const sumNights = (ps: Period[]) => ps.reduce((a, p) => a + p.nights, 0);
const sumKWh = (ps: Period[]) => ps.reduce((a, p) => a + p.kWh, 0);
const avgPerNight = (ps: Period[]) => sumKWh(ps) / sumNights(ps);
const pctLess = (lo: number, hi: number) => Math.round((1 - lo / hi) * 100);

function groupBy<K>(ps: Period[], key: (p: Period) => K | null): Map<K, Period[]> {
  const m = new Map<K, Period[]>();
  for (const p of ps) {
    const k = key(p);
    if (k === null) continue;
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return m;
}

function lowHigh<T extends { avg: number }>(xs: T[]): [T, T] {
  const lo = xs.reduce((a, b) => (b.avg < a.avg ? b : a));
  const hi = xs.reduce((a, b) => (b.avg > a.avg ? b : a));
  return [lo, hi];
}

export function setpointComparison(periods: Period[]): Finding | null {
  const ok = [...groupBy(periods, (p) => p.end.acSetpoint)]
    .filter(([, ps]) => sumNights(ps) >= 3)
    .map(([sp, ps]) => ({ sp, avg: avgPerNight(ps), nights: sumNights(ps) }))
    .sort((a, b) => a.sp - b.sp);
  if (ok.length < 2) return null;
  const [lo, hi] = lowHigh(ok);
  return {
    id: 'setpoint',
    title: 'AC setting',
    text: `Nights at ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than at ${hi.sp}°C (${lo.avg.toFixed(2)} vs ${hi.avg.toFixed(2)} kWh/night).`,
    basis: ok.reduce((a, g) => a + g.nights, 0),
    chart: { kind: 'bar', labels: ok.map((g) => `${g.sp}°C`), values: ok.map((g) => round(g.avg)), yLabel: 'kWh / night' },
  };
}

export function heatEffect(periods: Period[]): Finding | null {
  const withTemp = periods.filter((p) => p.end.outdoorAvg !== null);
  if (withTemp.length < 5) return null;
  const points = withTemp.map((p) => ({ x: p.end.outdoorAvg as number, y: p.perNight }));
  const { slope, intercept, r2 } = linearRegression(points);
  const strength = r2 < 0.2 ? 'weak' : r2 < 0.5 ? 'moderate' : 'strong';
  return {
    id: 'heat',
    title: 'Outdoor heat',
    text: `Each +1°C outside ${slope >= 0 ? 'adds' : 'cuts'} about ${Math.abs(slope).toFixed(2)} kWh per night (${strength} link, R² ${r2.toFixed(2)}).`,
    basis: sumNights(withTemp),
    chart: { kind: 'scatter', points, line: { slope, intercept }, xLabel: 'Outdoor avg °C', yLabel: 'kWh / night' },
  };
}

export function setpointByHeat(periods: Period[]): Finding | null {
  const usable = periods.filter((p) => p.end.outdoorAvg !== null && p.end.acSetpoint !== null);
  const bands = groupBy(usable, (p) => Math.round((p.end.outdoorAvg as number) / 3) * 3);
  const sentences: string[] = [];
  let basis = 0;
  for (const [center, ps] of [...bands].sort((a, b) => a[0] - b[0])) {
    const ok = [...groupBy(ps, (p) => p.end.acSetpoint)]
      .filter(([, g]) => g.length >= 2)
      .map(([sp, g]) => ({ sp, avg: avgPerNight(g), nights: sumNights(g) }));
    if (ok.length < 2) continue;
    const [lo, hi] = lowHigh(ok);
    sentences.push(`Around ${center}°C outside, ${lo.sp}°C used ${pctLess(lo.avg, hi.avg)}% less than ${hi.sp}°C.`);
    basis += ok.reduce((a, g) => a + g.nights, 0);
  }
  return sentences.length ? { id: 'setpoint-heat', title: 'Setting at similar outdoor heat', text: sentences.join(' '), basis } : null;
}

export function trend(periods: Period[], today: string): Finding | null {
  const sentences: string[] = [];
  let basis = 0;
  const compare = (label: string, prevLabel: string, cur: Period[], prev: Period[]) => {
    if (sumNights(cur) < 3 || sumNights(prev) < 3) return;
    const a = avgPerNight(cur);
    const b = avgPerNight(prev);
    const change = Math.round((a / b - 1) * 100);
    const rel = change === 0 ? 'the same as' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than`;
    sentences.push(`${label} averaged ${a.toFixed(2)} kWh/night, ${rel} ${prevLabel}.`);
    basis += sumNights(cur) + sumNights(prev);
  };
  const between = (from: string, to: string) => periods.filter((p) => p.nightDate >= from && p.nightDate <= to);
  compare('This week', 'last week', between(addDays(today, -6), today), between(addDays(today, -13), addDays(today, -7)));
  const month = monthOf(today);
  const prevMonth = addMonths(month, -1);
  compare(
    'This month',
    'last month',
    periods.filter((p) => monthOf(p.nightDate) === month),
    periods.filter((p) => monthOf(p.nightDate) === prevMonth),
  );
  return sentences.length ? { id: 'trend', title: 'Trend', text: sentences.join(' '), basis } : null;
}

export function extremes(periods: Period[]): Finding | null {
  if (periods.length < 3) return null;
  const best = periods.reduce((a, b) => (b.perNight < a.perNight ? b : a));
  const worst = periods.reduce((a, b) => (b.perNight > a.perNight ? b : a));
  const describe = (p: Period) => {
    const bits = [`${p.perNight.toFixed(2)} kWh`];
    if (p.end.acSetpoint !== null) bits.push(`AC ${p.end.acSetpoint}°C`);
    if (p.end.outdoorAvg !== null) bits.push(`${p.end.outdoorAvg.toFixed(1)}°C outside`);
    return `${formatShort(p.nightDate)} (${bits.join(', ')})`;
  };
  return { id: 'extremes', title: 'Best & worst nights', text: `Best: ${describe(best)}. Worst: ${describe(worst)}.`, basis: sumNights(periods) };
}

export function costFinding(periods: Period[], o: FindingOptions): Finding | null {
  if (!(o.pricePerKWh > 0)) return null;
  const month = monthOf(o.today);
  const ps = periods.filter((p) => monthOf(p.nightDate) === month);
  if (!ps.length) return null;
  const kWh = sumKWh(ps);
  const projected = avgPerNight(ps) * daysInMonth(month) * o.pricePerKWh;
  const monthName = parseKey(`${month}-01`).toLocaleDateString(undefined, { month: 'long' });
  return {
    id: 'cost',
    title: 'Cost',
    text: `Month to date: ${formatMoney(kWh * o.pricePerKWh, o.currency)} for ${kWh.toFixed(2)} kWh. At this pace, about ${formatMoney(projected, o.currency)} for all of ${monthName}.`,
    basis: sumNights(ps),
  };
}

export function computeFindings(periods: Period[], o: FindingOptions): Finding[] {
  return [
    costFinding(periods, o),
    setpointComparison(periods),
    heatEffect(periods),
    setpointByHeat(periods),
    trend(periods, o.today),
    extremes(periods),
  ].filter((f): f is Finding => f !== null);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/domain/findings.test.ts`
Expected: PASS (13 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain
git commit -m "feat(domain): findings (setpoint, heat regression, banded comparison, trend, extremes, cost)"
```

---

### Task 6: OCR adaptive threshold and connected components

**Files:**
- Create: `src/ocr/threshold.ts`, `src/ocr/components.ts`
- Test: `src/ocr/threshold.test.ts`

- [ ] **Step 1: Write the failing test `src/ocr/threshold.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { adaptiveThreshold } from './threshold';
import { components } from './components';

describe('adaptiveThreshold', () => {
  it('finds dark marks on a strong left-to-right brightness gradient', () => {
    const w = 120;
    const h = 40;
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = 230 - x;
    for (const x0 of [10, 90]) for (let y = 15; y < 25; y++) for (let x = x0; x < x0 + 10; x++) data[y * w + x] -= 40;
    const ink = adaptiveThreshold({ data, width: w, height: h }, 0.6, 12);
    // A global threshold can't get both: the bright-side mark (175) is brighter than the dark-side background (135).
    expect(ink[20 * w + 15]).toBe(1); // mark on bright side
    expect(ink[20 * w + 95]).toBe(1); // mark on dark side
    expect(ink[5 * w + 15]).toBe(0);
    expect(ink[5 * w + 95]).toBe(0);
  });
});

describe('components', () => {
  it('labels separate 4-connected blobs with bounding boxes', () => {
    const w = 10;
    const h = 5;
    const ink = new Uint8Array(w * h);
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [7, 3], [8, 3]]) ink[y * w + x] = 1;
    const cs = components(ink, w, h);
    expect(cs).toHaveLength(2);
    expect(cs[0]).toMatchObject({ x0: 1, y0: 1, x1: 2, y1: 2, w: 2, h: 2, area: 3 });
    expect(cs[1]).toMatchObject({ x0: 7, y0: 3, x1: 8, y1: 3, area: 2 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ocr/threshold.test.ts`
Expected: FAIL. Cannot resolve `./threshold`.

- [ ] **Step 3: Write `src/ocr/threshold.ts` and `src/ocr/components.ts`**

`src/ocr/threshold.ts`:
```ts
export interface GrayImage {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** Local-mean threshold. Returns 1 for ink (pixel darker than local mean minus C), else 0.
 *  blockFrac is the window size as a fraction of image height. */
export function adaptiveThreshold(img: GrayImage, blockFrac: number, C: number): Uint8Array {
  const { data, width: w, height: h } = img;
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      row += data[(y - 1) * w + x - 1];
      ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row;
    }
  }
  const r = (Math.round(h * blockFrac) | 1) >> 1;
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      ink[y * w + x] = data[y * w + x] < mean - C ? 1 : 0;
    }
  }
  return ink;
}
```

`src/ocr/components.ts`:
```ts
export interface Component {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w: number;
  h: number;
  area: number;
  pixels: number[]; // flat indices
}

/** 4-connected components of an ink mask (1 = ink). */
export function components(ink: Uint8Array, w: number, h: number): Component[] {
  const label = new Int32Array(w * h).fill(-1);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!ink[i] || label[i] !== -1) continue;
    const c: Component = { x0: w, y0: h, x1: -1, y1: -1, w: 0, h: 0, area: 0, pixels: [] };
    const id = out.length;
    label[i] = id;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop() as number;
      const x = p % w;
      const y = (p / w) | 0;
      c.area++;
      c.pixels.push(p);
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      const visit = (q: number) => {
        if (ink[q] && label[q] === -1) {
          label[q] = id;
          stack.push(q);
        }
      };
      if (x + 1 < w) visit(p + 1);
      if (x > 0) visit(p - 1);
      if (y + 1 < h) visit(p + w);
      if (y > 0) visit(p - w);
    }
    c.w = c.x1 - c.x0 + 1;
    c.h = c.y1 - c.y0 + 1;
    out.push(c);
  }
  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ocr/threshold.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ocr
git commit -m "feat(ocr): adaptive threshold and connected components"
```

---

### Task 7: Seven-segment decoder

**Files:**
- Create: `src/ocr/segments.ts`
- Test: `src/ocr/segments.test.ts`

- [ ] **Step 1: Write the failing test `src/ocr/segments.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { decodeSevenSegment } from './segments';

const SEGS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
  '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
};

/** Draws an LCD-style number (segments separated by small gaps) into an ink mask.
 *  slant > 0 leans the tops of digits to the right, like the real meter. */
function render(text: string, slant = 0) {
  const DW = 50, DH = 90, T = 10, G = 3, PITCH = 80, M = 30;
  const rects: [number, number, number, number][] = [];
  let x = M;
  for (const ch of text) {
    if (ch === '.') {
      rects.push([x - 20, M + DH - 10, 10, 10]);
      continue;
    }
    const s = SEGS[ch];
    const add = (k: string, r: [number, number, number, number]) => { if (s.includes(k)) rects.push(r); };
    const hw = DW - 2 * (T + G);
    const vh = DH / 2 - 2 * G;
    add('a', [x + T + G, M, hw, T]);
    add('g', [x + T + G, M + DH / 2 - T / 2, hw, T]);
    add('d', [x + T + G, M + DH - T, hw, T]);
    add('f', [x, M + G, T, vh]);
    add('e', [x, M + DH / 2 + G, T, vh]);
    add('b', [x + DW - T, M + G, T, vh]);
    add('c', [x + DW - T, M + DH / 2 + G, T, vh]);
    x += PITCH;
  }
  const w = x + M, h = DH + 2 * M, cy = M + DH / 2;
  const ink = new Uint8Array(w * h);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const xu = px - (cy - py) * slant;
      if (rects.some(([rx, ry, rw, rh]) => xu >= rx && xu < rx + rw && py >= ry && py < ry + rh)) ink[py * w + px] = 1;
    }
  }
  return { ink, w, h };
}

describe('decodeSevenSegment', () => {
  const cases = ['5.688', '0.123', '4.567', '89.01', '7.777', '3.141', '12.30', '1.111', '20.96'];
  for (const text of cases) {
    for (const slant of [0, 0.12, 0.2]) {
      it(`reads ${text} at slant ${slant}`, () => {
        const { ink, w, h } = render(text, slant);
        expect(decodeSevenSegment(ink, w, h).text).toBe(text);
      });
    }
  }

  it('ignores a frame line touching the border', () => {
    const { ink, w, h } = render('5.688', 0.12);
    for (let x = 0; x < w; x++) ink[2 * w + x] = 1;
    expect(decodeSevenSegment(ink, w, h).text).toBe('5.688');
  });

  it('returns empty text for a blank image', () => {
    expect(decodeSevenSegment(new Uint8Array(100 * 50), 100, 50).text).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ocr/segments.test.ts`
Expected: FAIL. Cannot resolve `./segments`.

- [ ] **Step 3: Write `src/ocr/segments.ts`**

```ts
import { components, type Component } from './components';

// Segment order a b c d e f g → digit. Includes common variants (6/9 without tail, 7 with f).
const SEGMAP: Record<string, string> = {
  '1111110': '0', '0110000': '1', '1101101': '2', '1111001': '3', '0110011': '4',
  '1011011': '5', '1011111': '6', '1110000': '7', '1111111': '8', '1111011': '9',
  '0011111': '6', '1110011': '9', '1110010': '7',
};

// Sampling zones [u0, v0, u1, v1] as fractions of the digit box, for a b c d e f g.
const ZONES: [number, number, number, number][] = [
  [0.3, 0.0, 0.7, 0.14],
  [0.78, 0.18, 1.0, 0.4],
  [0.78, 0.6, 1.0, 0.82],
  [0.3, 0.86, 0.7, 1.0],
  [0.0, 0.6, 0.22, 0.82],
  [0.0, 0.18, 0.22, 0.4],
  [0.3, 0.43, 0.7, 0.57],
];

export interface DecodeResult {
  text: string; // digits, '.', and '?' for unrecognized digits
  slantDeg: number;
}

interface Group {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  parts: Component[];
}

export function decodeSevenSegment(inkIn: Uint8Array, w: number, h: number): DecodeResult {
  const ink = Uint8Array.from(inkIn);

  // 1. Drop blobs touching the border (frame, cut-off neighbours), specks and long lines.
  for (const c of components(ink, w, h)) {
    const border = c.x0 === 0 || c.y0 === 0 || c.x1 === w - 1 || c.y1 === h - 1;
    const speck = c.area < w * h * 0.0005;
    const line = c.w > 6 * c.h || c.h > 6 * c.w || c.w > w * 0.6;
    if (border || speck || line) for (const p of c.pixels) ink[p] = 0;
  }

  // 2. Digit band: longest run of rows containing ink, allowing gaps up to 6% of height.
  const rows = new Array<number>(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows[y] += ink[y * w + x];
  let band: [number, number] = [0, -1];
  let start = -1;
  let gap = 0;
  for (let y = 0; y <= h; y++) {
    const on = y < h && rows[y] > 0;
    if (on) {
      if (start < 0) start = y;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap > h * 0.06 || y === h) {
        const end = y - gap;
        if (end - start > band[1] - band[0]) band = [start, end];
        start = -1;
        gap = 0;
      }
    }
  }
  const [top, bottom] = band;
  const H = bottom - top + 1;
  if (H < 10) return { text: '', slantDeg: 0 };

  // 3. Italic slant: median x-on-y regression slope of tall segments in the band.
  const slopes: number[] = [];
  for (const c of components(ink, w, h)) {
    if (c.y0 < top - 1 || c.y1 > bottom + 1 || !(c.h > 1.8 * c.w && c.h > H * 0.2)) continue;
    let sx = 0, sy = 0, syy = 0, sxy = 0;
    const n = c.pixels.length;
    for (const p of c.pixels) {
      const x = p % w;
      const y = (p / w) | 0;
      sx += x; sy += y; syy += y * y; sxy += x * y;
    }
    const den = n * syy - sy * sy;
    if (den > 0) slopes.push((n * sxy - sx * sy) / den);
  }
  slopes.sort((a, b) => a - b);
  const t = slopes.length ? -slopes[slopes.length >> 1] : 0;

  // 4. Shear upright around the band's middle row.
  const pad = Math.ceil(Math.abs(t) * h) + 1;
  const W = w + 2 * pad;
  const I = new Uint8Array(W * h);
  const mid = (top + bottom) / 2;
  for (let y = 0; y < h; y++) {
    const off = Math.round((y - mid) * t);
    for (let x = 0; x < w; x++) if (ink[y * w + x]) I[y * W + x + pad + off] = 1;
  }

  // 5. Split decimal dots from segments; group segments into digits by x-overlap.
  const comps = components(I, W, h);
  const isDot = (c: Component) => c.w < H * 0.22 && c.h < H * 0.22 && c.w / c.h > 0.4 && c.w / c.h < 2.5 && c.y0 > top + H * 0.65;
  const dots = comps.filter(isDot);
  const segs = comps.filter((c) => !isDot(c) && Math.max(c.w, c.h) > H * 0.15).sort((a, b) => a.x0 - b.x0);
  const groups: Group[] = [];
  for (const c of segs) {
    const g = groups[groups.length - 1];
    if (g && c.x0 <= g.x1 + H * 0.05) {
      g.x0 = Math.min(g.x0, c.x0);
      g.x1 = Math.max(g.x1, c.x1);
      g.y0 = Math.min(g.y0, c.y0);
      g.y1 = Math.max(g.y1, c.y1);
      g.parts.push(c);
    } else {
      groups.push({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, parts: [c] });
    }
  }

  // 6. Classify each digit by sampling its 7 segment zones.
  const frac = (x0: number, y0: number, x1: number, y1: number) => {
    let ink2 = 0, total = 0;
    for (let y = Math.round(y0); y <= Math.round(y1); y++) {
      for (let x = Math.round(x0); x <= Math.round(x1); x++) {
        total++;
        if (x >= 0 && x < W && y >= 0 && y < h && I[y * W + x]) ink2++;
      }
    }
    return total ? ink2 / total : 0;
  };
  const isNarrow = (g: Group) => g.x1 - g.x0 + 1 < (g.y1 - g.y0 + 1) * 0.3;
  const hasLeft = (g: Group) => g.parts.some((c) => c.h > 1.5 * c.w && c.x0 <= g.x0 + (g.x1 - g.x0) * 0.15);
  const refWidths = groups.filter((g) => !isNarrow(g) && hasLeft(g)).map((g) => g.x1 - g.x0 + 1).sort((a, b) => a - b);
  const refW = refWidths.length ? refWidths[refWidths.length >> 1] : null;

  const digits = groups.map((g0) => {
    if (isNarrow(g0)) return { ch: '1', x0: g0.x0, x1: g0.x1 };
    // Digits without left verticals (3, 7) are anchored on their right edge.
    const g = hasLeft(g0) || refW === null ? g0 : { ...g0, x0: g0.x1 - refW + 1 };
    const gw = g.x1 - g.x0 + 1;
    const gh = g.y1 - g.y0 + 1;
    const bits = ZONES.map(([u0, v0, u1, v1]) => (frac(g.x0 + u0 * gw, g.y0 + v0 * gh, g.x0 + u1 * gw, g.y0 + v1 * gh) > 0.25 ? '1' : '0')).join('');
    return { ch: SEGMAP[bits] ?? '?', x0: g.x0, x1: g.x1 };
  });

  // 7. Insert a decimal point where a dot sits between two digits.
  let text = '';
  digits.forEach((d, i) => {
    text += d.ch;
    const next = digits[i + 1];
    if (next && dots.some((p) => p.x0 >= d.x1 - H * 0.08 && p.x1 <= next.x0 + H * 0.08)) text += '.';
  });
  return { text, slantDeg: Math.round((Math.atan(t) * 1800) / Math.PI) / 10 };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ocr/segments.test.ts` (timeout 60 s)
Expected: PASS (29 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ocr
git commit -m "feat(ocr): seven-segment decoder (deslant, digit grouping, zone sampling)"
```

---

### Task 8: Majority-vote reader + real-photo acceptance test

**Files:**
- Create: `src/ocr/vote.ts`, `tests/helpers/sharpGray.ts`, `tests/fixtures/meter-5688.jpg`
- Test: `tests/ocr-fixture.test.ts`

- [ ] **Step 1: Copy the fixture photo**

```bash
mkdir -p tests/fixtures tests/helpers
cp "/d/Downloads/941828955_1180255895010326_4890791641546710182_n.jpg" tests/fixtures/meter-5688.jpg
```

- [ ] **Step 2: Write `tests/helpers/sharpGray.ts` (Node stand-in for the canvas adapter)**

```ts
import sharp from 'sharp';
import type { Crop } from '../../src/domain/types';
import type { GrayImage } from '../../src/ocr/threshold';

/** Same contract as src/ocr/canvas.ts grayCrop: apply EXIF orientation, rotate clockwise by
 *  angleDeg on an expanded white canvas, crop (normalized to the rotated image), scale to targetH. */
export async function sharpGray(file: string, angleDeg: number, crop: Crop, targetH = 200): Promise<GrayImage> {
  const rotated = await sharp(file).rotate().rotate(angleDeg, { background: '#ffffff' }).toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = rotated.info;
  const left = Math.max(0, Math.round(crop.x * W));
  const top = Math.max(0, Math.round(crop.y * H));
  const width = Math.min(W - left, Math.round(crop.w * W));
  const height = Math.min(H - top, Math.round(crop.h * H));
  const { data, info } = await sharp(rotated.data)
    .extract({ left, top, width, height })
    .resize({ height: targetH })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}
```

- [ ] **Step 3: Write the failing test `tests/ocr-fixture.test.ts`**

```ts
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readMeter, VOTE_ANGLES } from '../src/ocr/vote';
import type { GrayImage } from '../src/ocr/threshold';
import { sharpGray } from './helpers/sharpGray';

const FIXTURE = fileURLToPath(new URL('./fixtures/meter-5688.jpg', import.meta.url));
// Determined in the 2026-12-04 spike: 16° levels the display; crop frames the kWh row with margin.
const ANGLE = 16;
const CROP = { x: 0.4307, y: 0.3378, w: 0.2755, h: 0.0975 };

describe('real meter photo', () => {
  it('reads 5.688 by majority vote', async () => {
    const images = new Map<number, GrayImage>();
    for (const d of VOTE_ANGLES) images.set(ANGLE + d, await sharpGray(FIXTURE, ANGLE + d, CROP));
    const result = readMeter((a) => images.get(a) as GrayImage, ANGLE);
    expect(result.value).toBe('5.688');
    expect(result.candidates[0].votes).toBeGreaterThanOrEqual(result.total / 2);
    expect(result.uncertain).toBe(false);
  }, 60_000);
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/ocr-fixture.test.ts`
Expected: FAIL. Cannot resolve `../src/ocr/vote`.

- [ ] **Step 5: Write `src/ocr/vote.ts`**

```ts
import { adaptiveThreshold, type GrayImage } from './threshold';
import { decodeSevenSegment } from './segments';

export const VOTE_ANGLES = [-6, -4, -2, 0, 2, 4, 6];
const THRESHOLDS: [blockFrac: number, C: number][] = [
  [0.6, 12],
  [0.8, 10],
];

export interface Candidate {
  text: string;
  votes: number;
}

export interface ReadResult {
  value: string | null;
  candidates: Candidate[]; // up to 3, most votes first
  total: number;
  uncertain: boolean;
}

/** Decodes the crop at several rotations and threshold settings; the most common all-digit
 *  reading wins. getGray must return the grayscale crop rotated to the given absolute angle. */
export function readMeter(getGray: (angleDeg: number) => GrayImage, baseAngle: number): ReadResult {
  const votes = new Map<string, number>();
  let total = 0;
  for (const d of VOTE_ANGLES) {
    const img = getGray(baseAngle + d);
    for (const [blockFrac, C] of THRESHOLDS) {
      total++;
      const { text } = decodeSevenSegment(adaptiveThreshold(img, blockFrac, C), img.width, img.height);
      if (/^\d+(\.\d+)?$/.test(text)) votes.set(text, (votes.get(text) ?? 0) + 1);
    }
  }
  const candidates = [...votes].map(([text, v]) => ({ text, votes: v })).sort((a, b) => b.votes - a.votes);
  const [first, second] = candidates;
  const uncertain = !first || first.votes / total < 0.4 || (second !== undefined && second.votes === first.votes);
  return { value: first?.text ?? null, candidates: candidates.slice(0, 3), total, uncertain };
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run tests/ocr-fixture.test.ts` (timeout 120 s)
Expected: PASS. If it fails with a value other than `5.688`, the decoder port differs from the spike. Diff `src/ocr/segments.ts` against the plan's Task 7 code. Do NOT loosen the assertion.

- [ ] **Step 7: Commit**

```bash
git add src/ocr tests
git commit -m "feat(ocr): multi-angle majority vote reader + real-photo acceptance test"
```

---

### Task 9: Parse and plausibility checks

**Files:**
- Create: `src/ocr/parse.ts`
- Test: `src/ocr/parse.test.ts`

- [ ] **Step 1: Write the failing test `src/ocr/parse.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { checkPlausibility, parseMeterText } from './parse';

describe('parseMeterText', () => {
  it('parses a normal reading', () => {
    expect(parseMeterText('5.688')).toEqual({ kWh: 5.688, decimalInserted: false });
    expect(parseMeterText('123.45')).toEqual({ kWh: 123.45, decimalInserted: false });
  });

  it('inserts the decimal after the first digit for 4 bare digits', () => {
    expect(parseMeterText('5688')).toEqual({ kWh: 5.688, decimalInserted: true });
  });

  it('rejects unreadable text', () => {
    for (const t of [null, '', '?.68?', '5.6.8', '12345678']) expect(parseMeterText(t).kWh).toBeNull();
  });
});

describe('checkPlausibility', () => {
  const prev = { kWh: 5, takenAt: '2026-12-03T00:00:00.000Z' };
  const next = '2026-12-04T00:00:00.000Z';

  it('accepts a normal increase', () => {
    expect(checkPlausibility(5.688, prev, next)).toEqual([]);
  });

  it('flags a value lower than the previous reading', () => {
    expect(checkPlausibility(4.9, prev, next)).toEqual(['lower-than-previous']);
  });

  it('flags a jump above 30 kWh per elapsed day', () => {
    expect(checkPlausibility(40, prev, next)).toEqual(['too-large-jump']);
    expect(checkPlausibility(40, prev, '2026-12-05T00:00:00.000Z')).toEqual([]);
  });

  it('has nothing to compare for the first reading', () => {
    expect(checkPlausibility(5, null, next)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/ocr/parse.test.ts`
Expected: FAIL. Cannot resolve `./parse`.

- [ ] **Step 3: Write `src/ocr/parse.ts`**

```ts
export type PlausibilityFlag = 'lower-than-previous' | 'too-large-jump';

export interface ParsedText {
  kWh: number | null;
  decimalInserted: boolean;
}

const MAX_KWH_PER_DAY = 30;

export function parseMeterText(text: string | null): ParsedText {
  const t = (text ?? '').trim();
  if (/^\d{1,5}\.\d{1,3}$/.test(t)) return { kWh: Number(t), decimalInserted: false };
  if (/^\d{4}$/.test(t)) return { kWh: Number(`${t[0]}.${t.slice(1)}`), decimalInserted: true };
  return { kWh: null, decimalInserted: false };
}

export function checkPlausibility(
  kWh: number,
  prev: { kWh: number; takenAt: string } | null,
  takenAt: string,
): PlausibilityFlag[] {
  if (!prev) return [];
  if (kWh < prev.kWh) return ['lower-than-previous'];
  const days = Math.max(1, (Date.parse(takenAt) - Date.parse(prev.takenAt)) / 86_400_000);
  return kWh - prev.kWh > MAX_KWH_PER_DAY * days ? ['too-large-jump'] : [];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/ocr/parse.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ocr
git commit -m "feat(ocr): parse meter text and plausibility flags"
```

---

### Task 10: Storage (Dexie)

**Files:**
- Create: `src/data/db.ts`, `src/data/hooks.ts`
- Test: `src/data/db.test.ts`

- [ ] **Step 1: Write the failing test `src/data/db.test.ts`**

```ts
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, deleteReading, getSettings, listReadings, newId, replaceAllReadings, saveReading, saveSettings } from './db';
import { DEFAULT_SETTINGS, type Reading } from '../domain/types';

const R = (takenAt: string, kWh: number): Reading => ({
  id: newId(), takenAt, kWh, acSetpoint: 24, outdoorAvg: null, outdoorMax: null, photoThumb: null, note: '', isReset: false,
});

beforeEach(async () => {
  await db.readings.clear();
  await db.settings.clear();
});

describe('settings', () => {
  it('returns defaults when nothing is stored', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('merges saved patches over defaults', async () => {
    await saveSettings({ pricePerKWh: 12.5, currency: 'PHP' });
    await saveSettings({ ocr: { angle: 16, crop: { x: 0.4, y: 0.3, w: 0.3, h: 0.1 } } });
    const s = await getSettings();
    expect(s.pricePerKWh).toBe(12.5);
    expect(s.currency).toBe('PHP');
    expect(s.ocr.angle).toBe(16);
    expect(s.location).toBeNull();
  });
});

describe('readings', () => {
  it('saves, lists by time and deletes', async () => {
    const b = R('2026-12-04T00:00:00.000Z', 6);
    const a = R('2026-12-03T00:00:00.000Z', 5);
    await saveReading(b);
    await saveReading(a);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([5, 6]);
    await deleteReading(a.id);
    expect(await listReadings()).toHaveLength(1);
  });

  it('replaces all readings atomically', async () => {
    await saveReading(R('2026-12-03T00:00:00.000Z', 5));
    await replaceAllReadings([R('2026-11-01T00:00:00.000Z', 1)]);
    expect((await listReadings()).map((r) => r.kWh)).toEqual([1]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/data/db.test.ts`
Expected: FAIL. Cannot resolve `./db`.

- [ ] **Step 3: Write `src/data/db.ts` and `src/data/hooks.ts`**

`src/data/db.ts`:
```ts
import Dexie, { type Table } from 'dexie';
import { DEFAULT_SETTINGS, type Reading, type Settings } from '../domain/types';

interface SettingsRow {
  key: string;
  value: Partial<Settings>;
}

export class AppDB extends Dexie {
  readings!: Table<Reading, string>;
  settings!: Table<SettingsRow, string>;

  constructor(name = 'dorm-ac-tracker') {
    super(name);
    this.version(1).stores({ readings: 'id, takenAt', settings: 'key' });
  }
}

export const db = new AppDB();

export const newId = (): string => crypto.randomUUID();

export function mergeSettings(v: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...v,
    ocr: { ...DEFAULT_SETTINGS.ocr, ...v?.ocr, crop: { ...DEFAULT_SETTINGS.ocr.crop, ...v?.ocr?.crop } },
  };
}

export async function getSettings(): Promise<Settings> {
  return mergeSettings((await db.settings.get('app'))?.value);
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const current = await getSettings();
  await db.settings.put({ key: 'app', value: { ...current, ...patch } });
}

export function listReadings(): Promise<Reading[]> {
  return db.readings.orderBy('takenAt').toArray();
}

export async function saveReading(r: Reading): Promise<void> {
  await db.readings.put(r);
  void requestPersistentStorage();
}

export async function deleteReading(id: string): Promise<void> {
  await db.readings.delete(id);
}

export async function putReadings(rs: Reading[]): Promise<void> {
  await db.readings.bulkPut(rs);
}

export async function replaceAllReadings(rs: Reading[]): Promise<void> {
  await db.transaction('rw', db.readings, async () => {
    await db.readings.clear();
    await db.readings.bulkPut(rs);
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // not supported: data still saved, just evictable
  }
  return false;
}
```

`src/data/hooks.ts`:
```ts
import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings, listReadings } from './db';
import type { Reading, Settings } from '../domain/types';

export function useReadings(): Reading[] | undefined {
  return useLiveQuery(() => listReadings(), []);
}

export function useSettings(): Settings | undefined {
  return useLiveQuery(() => getSettings(), []);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/data/db.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/data
git commit -m "feat(data): Dexie storage for readings and settings + live hooks"
```

---

### Task 11: Weather (Open-Meteo)

**Files:**
- Create: `src/data/weather.ts`, `src/data/weatherSync.ts`
- Test: `src/data/weather.test.ts`

- [ ] **Step 1: Write the failing test `src/data/weather.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { buildWeatherUrl, fetchPeriodTemps, geocode, summarizeHourly } from './weather';

const loc = { lat: 14.5995, lon: 120.9842, label: 'Test City' };
const local = (y: number, m: number, d: number, h: number) => new Date(y, m - 1, d, h).toISOString();

describe('summarizeHourly', () => {
  it('averages and maxes hours inside the period', () => {
    const times = ['2026-12-03T20:00', '2026-12-03T21:00', '2026-12-03T22:00', '2026-12-03T23:00'];
    const temps = [30, 28, 26, null];
    expect(summarizeHourly(times, temps, local(2026, 12, 3, 21), local(2026, 12, 3, 23))).toEqual({ avg: 27, max: 28 });
  });

  it('returns null when no hours fall inside', () => {
    expect(summarizeHourly(['2026-12-01T00:00'], [20], local(2026, 12, 3, 21), local(2026, 12, 3, 23))).toBeNull();
  });
});

describe('buildWeatherUrl', () => {
  it('uses the forecast endpoint for recent periods', () => {
    const url = buildWeatherUrl(loc, local(2026, 12, 3, 8), local(2026, 12, 4, 8), new Date(2026, 11, 4, 9));
    expect(url).toContain('https://api.open-meteo.com/v1/forecast?');
    expect(url).toContain('start_date=2026-12-03');
    expect(url).toContain('end_date=2026-12-04');
    expect(url).toContain('hourly=temperature_2m');
    expect(url).toContain('timezone=auto');
  });

  it('uses the archive endpoint for old periods', () => {
    const url = buildWeatherUrl(loc, local(2026, 6, 1, 8), local(2026, 6, 2, 8), new Date(2026, 11, 4));
    expect(url).toContain('https://archive-api.open-meteo.com/v1/archive?');
  });
});

describe('fetchers', () => {
  const fakeFetch = (body: unknown, ok = true) =>
    (async () => ({ ok, status: ok ? 200 : 500, json: async () => body })) as unknown as typeof fetch;

  it('fetches and summarizes period temps', async () => {
    const body = { hourly: { time: ['2026-12-03T22:00', '2026-12-04T02:00'], temperature_2m: [29, 27] } };
    const t = await fetchPeriodTemps(loc, local(2026, 12, 3, 21), local(2026, 12, 4, 8), fakeFetch(body), new Date(2026, 11, 4, 9));
    expect(t).toEqual({ avg: 28, max: 29 });
  });

  it('throws on HTTP errors', async () => {
    await expect(fetchPeriodTemps(loc, local(2026, 12, 3, 21), local(2026, 12, 4, 8), fakeFetch({}, false))).rejects.toThrow('Open-Meteo 500');
  });

  it('maps geocoding results to labelled locations', async () => {
    const body = { results: [{ latitude: 1, longitude: 2, name: 'Town', admin1: 'Region', country: 'Country' }] };
    expect(await geocode('Town', fakeFetch(body))).toEqual([{ lat: 1, lon: 2, label: 'Town, Region, Country' }]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/data/weather.test.ts`
Expected: FAIL. Cannot resolve `./weather`.

- [ ] **Step 3: Write `src/data/weather.ts` and `src/data/weatherSync.ts`**

`src/data/weather.ts`:
```ts
import type { GeoLocation } from '../domain/types';
import { dateKey } from '../domain/dates';

export interface TempSummary {
  avg: number;
  max: number;
}

type Fetch = typeof fetch;
const DAY_MS = 86_400_000;

/** times are Open-Meteo local times ("YYYY-MM-DDTHH:mm", timezone=auto); they are parsed as
 *  device-local, which assumes the phone is in the dorm's timezone. */
export function summarizeHourly(times: string[], temps: (number | null)[], startISO: string, endISO: string): TempSummary | null {
  const s = Date.parse(startISO);
  const e = Date.parse(endISO);
  const vals: number[] = [];
  times.forEach((t, i) => {
    const ms = new Date(t).getTime();
    const v = temps[i];
    if (ms >= s && ms <= e && v !== null && v !== undefined) vals.push(v);
  });
  if (!vals.length) return null;
  return { avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10, max: Math.max(...vals) };
}

export function buildWeatherUrl(loc: GeoLocation, startISO: string, endISO: string, now = new Date()): string {
  const recent = now.getTime() - Date.parse(startISO) <= 85 * DAY_MS;
  const base = recent ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const params = new URLSearchParams({
    latitude: loc.lat.toFixed(4),
    longitude: loc.lon.toFixed(4),
    hourly: 'temperature_2m',
    timezone: 'auto',
    start_date: dateKey(new Date(startISO)),
    end_date: dateKey(new Date(endISO)),
  });
  return `${base}?${params}`;
}

export async function fetchPeriodTemps(
  loc: GeoLocation,
  startISO: string,
  endISO: string,
  fetchFn: Fetch = fetch,
  now = new Date(),
): Promise<TempSummary | null> {
  const res = await fetchFn(buildWeatherUrl(loc, startISO, endISO, now));
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  const body = (await res.json()) as { hourly?: { time: string[]; temperature_2m: (number | null)[] } };
  if (!body.hourly) return null;
  return summarizeHourly(body.hourly.time, body.hourly.temperature_2m, startISO, endISO);
}

export async function geocode(name: string, fetchFn: Fetch = fetch): Promise<GeoLocation[]> {
  const params = new URLSearchParams({ name, count: '5', format: 'json' });
  const res = await fetchFn(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const body = (await res.json()) as {
    results?: { latitude: number; longitude: number; name: string; admin1?: string; country?: string }[];
  };
  return (body.results ?? []).map((r) => ({
    lat: r.latitude,
    lon: r.longitude,
    label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
  }));
}
```

`src/data/weatherSync.ts`:
```ts
import { db, getSettings, listReadings } from './db';
import { fetchPeriodTemps } from './weather';

/** Fills outdoor temps for readings that close a period and don't have them yet.
 *  Failures are swallowed; the next call retries. Returns how many readings were filled. */
export async function fillMissingTemps(): Promise<number> {
  const settings = await getSettings();
  if (!settings.location) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const readings = await listReadings();
  let filled = 0;
  for (let i = 1; i < readings.length; i++) {
    const r = readings[i];
    if (r.outdoorAvg !== null) continue;
    try {
      const t = await fetchPeriodTemps(settings.location, readings[i - 1].takenAt, r.takenAt);
      if (t) {
        await db.readings.update(r.id, { outdoorAvg: t.avg, outdoorMax: t.max });
        filled++;
      }
    } catch {
      // offline or API error: retry on next call
    }
  }
  return filled;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/data/weather.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/data
git commit -m "feat(data): Open-Meteo period temperatures, geocoding, background fill"
```

---

### Task 12: Backup export/import

**Files:**
- Create: `src/data/backup.ts`
- Test: `src/data/backup.test.ts`

- [ ] **Step 1: Write the failing test `src/data/backup.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { fromBackup, needsBackupReminder, parseBackup, toBackup } from './backup';
import { DEFAULT_SETTINGS, type Reading } from '../domain/types';

const reading: Reading = {
  id: 'a', takenAt: '2026-12-04T00:01:00.000Z', kWh: 5.688, acSetpoint: 24, outdoorAvg: 27.5, outdoorMax: 30,
  photoThumb: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), note: 'hi', isReset: false,
};

describe('backup', () => {
  it('round-trips readings including the photo blob', async () => {
    const file = await toBackup([reading], DEFAULT_SETTINGS, new Date('2026-12-04T10:00:00Z'));
    const parsed = parseBackup(JSON.stringify(file));
    const [r] = fromBackup(parsed);
    expect(r).toMatchObject({ id: 'a', kWh: 5.688, acSetpoint: 24, note: 'hi' });
    expect(r.photoThumb?.type).toBe('image/jpeg');
    expect(new Uint8Array(await (r.photoThumb as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(parsed.exportedAt).toBe('2026-12-04T10:00:00.000Z');
  });

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('nope')).toThrow('Not a JSON file');
    expect(() => parseBackup('{"app":"other"}')).toThrow('Not an AC Meter Log backup');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":2,"readings":[]}')).toThrow('Unsupported backup version 2');
    expect(() => parseBackup('{"app":"dorm-ac-tracker","version":1,"readings":[{"id":1}]}')).toThrow('Reading #1 is invalid');
  });

  it('reminds after 14 days once there are 3+ readings', () => {
    const now = new Date('2026-12-20T00:00:00Z');
    expect(needsBackupReminder(2, null, now)).toBe(false);
    expect(needsBackupReminder(3, null, now)).toBe(true);
    expect(needsBackupReminder(3, '2026-12-10T00:00:00Z', now)).toBe(false);
    expect(needsBackupReminder(3, '2026-12-01T00:00:00Z', now)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/data/backup.test.ts`
Expected: FAIL. Cannot resolve `./backup`.

- [ ] **Step 3: Write `src/data/backup.ts`**

```ts
import type { Reading, Settings } from '../domain/types';

export const BACKUP_APP = 'dorm-ac-tracker';

type SerializedReading = Omit<Reading, 'photoThumb'> & { photoThumb: string | null };

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: 1;
  exportedAt: string;
  settings: Settings;
  readings: SerializedReading[];
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function blobToDataUrl(b: Blob): Promise<string> {
  return `data:${b.type || 'application/octet-stream'};base64,${bytesToBase64(new Uint8Array(await b.arrayBuffer()))}`;
}

export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([^;,]*);base64,(.*)$/.exec(url);
  if (!m) throw new Error('Invalid data URL');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

export async function toBackup(readings: Reading[], settings: Settings, now = new Date()): Promise<BackupFile> {
  return {
    app: BACKUP_APP,
    version: 1,
    exportedAt: now.toISOString(),
    settings,
    readings: await Promise.all(
      readings.map(async (r) => ({ ...r, photoThumb: r.photoThumb ? await blobToDataUrl(r.photoThumb) : null })),
    ),
  };
}

export function parseBackup(json: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Not a JSON file');
  }
  const f = raw as Partial<BackupFile> | null;
  if (!f || f.app !== BACKUP_APP) throw new Error('Not an AC Meter Log backup');
  if (f.version !== 1) throw new Error(`Unsupported backup version ${String(f.version)}`);
  if (!Array.isArray(f.readings)) throw new Error('Backup has no readings list');
  f.readings.forEach((r, i) => {
    if (typeof r?.id !== 'string' || typeof r.kWh !== 'number' || Number.isNaN(Date.parse(r.takenAt))) {
      throw new Error(`Reading #${i + 1} is invalid`);
    }
  });
  return f as BackupFile;
}

export function fromBackup(f: BackupFile): Reading[] {
  return f.readings.map((r) => ({
    acSetpoint: null,
    outdoorAvg: null,
    outdoorMax: null,
    note: '',
    isReset: false,
    ...r,
    photoThumb: r.photoThumb ? dataUrlToBlob(r.photoThumb) : null,
  }));
}

export function needsBackupReminder(readingCount: number, lastBackupAt: string | null, now = new Date()): boolean {
  if (readingCount < 3) return false;
  if (!lastBackupAt) return true;
  return now.getTime() - Date.parse(lastBackupAt) > 14 * 86_400_000;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/data/backup.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/data
git commit -m "feat(data): JSON backup export/import with validation and reminder"
```

---

### Task 13: App shell, styles, tab bar

**Files:**
- Create: `src/ui/TabBar.tsx`, `src/ui/useObjectUrl.ts`
- Create (stubs, replaced in Tasks 14–17): `src/ui/CalendarView.tsx`, `src/ui/FindingsView.tsx`, `src/ui/SettingsView.tsx`, `src/ui/add/AddReading.tsx`
- Modify: `src/App.tsx` (replace), `src/styles.css` (replace)

No unit tests (UI). Verified by `tsc` + build here and by the manual pass in Task 18.

- [ ] **Step 1: Replace `src/styles.css`**

```css
:root {
  --bg: #f5f6f8; --surface: #ffffff; --surface-2: #eef1f5; --text: #0f172a; --muted: #5b6577; --border: #dde2ea;
  --accent: #0f766e; --accent-ink: #ffffff; --danger: #c81e1e; --warn: #a15c07; --warn-bg: #fdf3d8;
  --heat-lo: #dff3ef; --heat-hi: #f97316;
  --radius: 14px; --shadow: 0 1px 2px rgb(15 23 42 / 0.05), 0 6px 18px rgb(15 23 42 / 0.05);
  --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0b1220; --surface: #121a2b; --surface-2: #1a2438; --text: #e6ebf3; --muted: #94a0b4; --border: #26314a;
    --accent: #2dd4bf; --accent-ink: #052523; --danger: #f87171; --warn: #fbbf24; --warn-bg: #33270a;
    --heat-lo: #15302e; --heat-hi: #f97316;
  }
}
* { box-sizing: border-box; }
html, body, #root { height: 100%; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.45 var(--font); -webkit-tap-highlight-color: transparent; }
.app { max-width: 560px; margin: 0 auto; min-height: 100%; padding: calc(env(safe-area-inset-top) + 12px) 16px calc(env(safe-area-inset-bottom) + 92px); }
h1 { font-size: 1.35rem; margin: 4px 0 12px; letter-spacing: -0.01em; }
h2 { font-size: 1.02rem; margin: 0 0 8px; }
p { margin: 0 0 8px; }
.muted { color: var(--muted); }
.num { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px; box-shadow: var(--shadow); margin-bottom: 12px; }
.stack > * + * { margin-top: 12px; }
.row { display: flex; gap: 8px; align-items: center; }
.row > .grow { flex: 1; }
.btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 12px; padding: 10px 16px; font: 600 1rem var(--font); cursor: pointer; min-height: 44px; text-align: center; }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
.btn.danger { color: var(--danger); }
.btn.block { display: flex; width: 100%; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn.icon { padding: 0; width: 44px; flex: none; font-size: 1.3rem; }
label.field { display: block; }
label.field > span { display: block; font-size: 0.85rem; color: var(--muted); margin-bottom: 4px; }
input, select, textarea { width: 100%; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; min-height: 44px; }
input:focus-visible, .btn:focus-visible, .cal-cell:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
input.big { font-family: var(--mono); font-size: 2rem; text-align: center; letter-spacing: 0.04em; }
input.flagged { border-color: var(--warn); background: var(--warn-bg); }
input[type="range"] { padding: 0; min-height: 32px; border: 0; background: none; accent-color: var(--accent); }
input[type="checkbox"] { width: 22px; height: 22px; min-height: 0; accent-color: var(--accent); }
.check { display: flex; gap: 10px; align-items: center; }
.banner { background: var(--warn-bg); border: 1px solid var(--warn); border-radius: 12px; padding: 8px 8px 8px 12px; margin-bottom: 12px; font-size: 0.9rem; display: flex; gap: 8px; align-items: center; }
.banner span { flex: 1; }
.flag { color: var(--warn); font-size: 0.9rem; }
.ok { color: var(--accent); font-size: 0.9rem; }
.empty { text-align: center; padding: 28px 12px; color: var(--muted); }

.tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; display: grid; grid-template-columns: repeat(4, 1fr); max-width: 560px; margin: 0 auto; background: var(--surface); border-top: 1px solid var(--border); padding: 4px 8px calc(env(safe-area-inset-bottom) + 4px); }
.tabbar button { appearance: none; border: 0; background: none; color: var(--muted); font: 600 0.72rem var(--font); display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 6px 0; min-height: 52px; cursor: pointer; }
.tabbar button[aria-current="page"] { color: var(--accent); }
.tabbar svg { width: 24px; height: 24px; }

.cal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cal-head h1 { margin: 0; text-align: center; flex: 1; }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0; }
.stat { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 8px 10px; min-width: 0; }
.stat small { display: block; color: var(--muted); font-size: 0.72rem; }
.stat b { display: block; font-family: var(--mono); font-size: 1rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.cal-dow { text-align: center; font-size: 0.7rem; color: var(--muted); padding: 2px 0; }
.cal-cell { appearance: none; aspect-ratio: 1 / 1.2; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--text); padding: 4px; display: flex; flex-direction: column; justify-content: space-between; align-items: flex-start; font: inherit; text-align: left; cursor: pointer; min-width: 0; overflow: hidden; }
.cal-cell.today { border-color: var(--accent); border-width: 2px; }
.cal-cell.span { border-style: dashed; }
.cal-cell .d { font-size: 0.72rem; color: var(--muted); }
.cal-cell .k { font-family: var(--mono); font-size: 0.78rem; font-weight: 700; }
.cal-cell .sp { font-size: 0.62rem; color: var(--muted); }
.cal-cell .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }

.sheet-backdrop { position: fixed; inset: 0; z-index: 20; background: rgb(0 0 0 / 0.45); display: flex; align-items: flex-end; justify-content: center; }
.sheet { background: var(--bg); width: 100%; max-width: 560px; max-height: 88vh; overflow: auto; border-radius: 18px 18px 0 0; padding: 16px 16px calc(env(safe-area-inset-bottom) + 16px); }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; margin: 0; font-size: 0.95rem; }
.kv dt { color: var(--muted); }
.kv dd { margin: 0; text-align: right; font-family: var(--mono); font-size: 0.9rem; }
.thumb { width: 100%; border-radius: 12px; display: block; margin-bottom: 12px; }
.reading-row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--border); }
.reading-row:first-of-type { border-top: 0; }

.crop-wrap { position: relative; width: 100%; touch-action: none; user-select: none; border-radius: 12px; overflow: hidden; background: #000; }
.crop-wrap canvas { display: block; width: 100%; height: auto; }
.crop-box { position: absolute; border: 2px solid var(--accent); box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.5); border-radius: 4px; cursor: move; touch-action: none; }
.crop-handle { position: absolute; right: -16px; bottom: -16px; width: 32px; height: 32px; border-radius: 50%; background: var(--accent); border: 3px solid #fff; cursor: nwse-resize; touch-action: none; }
.preview { display: flex; gap: 12px; align-items: center; }
.preview canvas { height: 48px; width: auto; max-width: 60%; background: #fff; border-radius: 6px; border: 1px solid var(--border); }
.preview .read { font-family: var(--mono); font-size: 1.5rem; font-weight: 700; }
.chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.chip { appearance: none; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 999px; padding: 6px 12px; font: 600 0.95rem var(--mono); cursor: pointer; min-height: 36px; }
.finding .basis { font-size: 0.75rem; color: var(--muted); margin-top: 8px; }
.chart { position: relative; height: 210px; }
.results { list-style: none; padding: 0; margin: 8px 0 0; }
.results li + li { margin-top: 6px; }
```

- [ ] **Step 2: Write `src/ui/useObjectUrl.ts` and `src/ui/TabBar.tsx`**

`src/ui/useObjectUrl.ts`:
```ts
import { useEffect, useState } from 'react';

export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}
```

`src/ui/TabBar.tsx`:
```tsx
import type { ReactNode } from 'react';

export type Tab = 'calendar' | 'add' | 'findings' | 'settings';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'calendar', label: 'Calendar', icon: <svg viewBox="0 0 24 24" {...stroke}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg> },
  { id: 'add', label: 'Add', icon: <svg viewBox="0 0 24 24" {...stroke}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg> },
  { id: 'findings', label: 'Findings', icon: <svg viewBox="0 0 24 24" {...stroke}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg> },
  { id: 'settings', label: 'Settings', icon: <svg viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg> },
];

export function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => (
        <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => onChange(t.id)}>
          {t.icon}
          {t.label}
        </button>
      ))}
    </nav>
  );
}
```

- [ ] **Step 3: Replace `src/App.tsx`**

Tasks 14–17 create the views it imports. Until then, create stub files so this compiles. Each stub is replaced by its task:

`src/ui/CalendarView.tsx`, `src/ui/FindingsView.tsx`, `src/ui/SettingsView.tsx`, `src/ui/add/AddReading.tsx` stubs, each exporting the named component with the prop types below and returning `null`:
```tsx
// src/ui/CalendarView.tsx (stub, replaced in Task 14)
import type { Period } from '../domain/periods';
import type { Reading, Settings } from '../domain/types';
export function CalendarView(_: { readings: Reading[]; periods: Period[]; settings: Settings; onEdit: (r: Reading) => void }) { return null; }
```
```tsx
// src/ui/FindingsView.tsx (stub, replaced in Task 16)
import type { Period } from '../domain/periods';
import type { Settings } from '../domain/types';
export function FindingsView(_: { periods: Period[]; settings: Settings }) { return null; }
```
```tsx
// src/ui/SettingsView.tsx (stub, replaced in Task 17)
import type { Reading, Settings } from '../domain/types';
export function SettingsView(_: { readings: Reading[]; settings: Settings }) { return null; }
```
```tsx
// src/ui/add/AddReading.tsx (stub, replaced in Task 15)
import type { Reading, Settings } from '../../domain/types';
export function AddReading(_: { readings: Reading[]; settings: Settings; editing: Reading | null; onDone: () => void }) { return null; }
```

`src/App.tsx`:
```tsx
import { useEffect, useMemo, useState } from 'react';
import { useReadings, useSettings } from './data/hooks';
import { fillMissingTemps } from './data/weatherSync';
import { needsBackupReminder } from './data/backup';
import { buildPeriods } from './domain/periods';
import type { Reading } from './domain/types';
import { TabBar, type Tab } from './ui/TabBar';
import { CalendarView } from './ui/CalendarView';
import { FindingsView } from './ui/FindingsView';
import { SettingsView } from './ui/SettingsView';
import { AddReading } from './ui/add/AddReading';

export default function App() {
  const readings = useReadings();
  const settings = useSettings();
  const [tab, setTab] = useState<Tab>('calendar');
  const [editing, setEditing] = useState<Reading | null>(null);
  const periods = useMemo(() => buildPeriods(readings ?? []), [readings]);

  const missingTemps = readings?.filter((r) => r.outdoorAvg === null).length ?? 0;
  const lat = settings?.location?.lat;
  const lon = settings?.location?.lon;
  useEffect(() => {
    void fillMissingTemps();
    const onOnline = () => void fillMissingTemps();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [missingTemps, lat, lon]);

  if (!readings || !settings) {
    return <div className="app"><p className="muted">Loading…</p></div>;
  }

  const go = (t: Tab) => {
    setEditing(null);
    setTab(t);
  };
  const startEdit = (r: Reading) => {
    setEditing(r);
    setTab('add');
  };

  return (
    <div className="app">
      {needsBackupReminder(readings.length, settings.lastBackupAt) && tab !== 'settings' && (
        <div className="banner" role="status">
          <span>Your data lives only on this phone. Export a backup now and then.</span>
          <button className="btn" onClick={() => go('settings')}>Back up</button>
        </div>
      )}
      {tab === 'calendar' && <CalendarView readings={readings} periods={periods} settings={settings} onEdit={startEdit} />}
      {tab === 'add' && (
        <AddReading key={editing?.id ?? 'new'} readings={readings} settings={settings} editing={editing} onDone={() => go('calendar')} />
      )}
      {tab === 'findings' && <FindingsView periods={periods} settings={settings} />}
      {tab === 'settings' && <SettingsView readings={readings} settings={settings} />}
      <TabBar tab={tab} onChange={go} />
    </div>
  );
}
```

- [ ] **Step 4: Type-check and build**

Run: `npx tsc --noEmit` (timeout 120 s), then `npx vite build` (timeout 120 s)
Expected: both succeed with no errors.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(ui): app shell, design tokens, tab bar, backup banner, weather sync trigger"
```

---

### Task 14: Calendar and day detail sheet

**Files:**
- Create: `src/ui/DaySheet.tsx`
- Modify: `src/ui/CalendarView.tsx` (replace stub)

- [ ] **Step 1: Write `src/ui/DaySheet.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { deleteReading } from '../data/db';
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
  onEdit: (r: Reading) => void;
}

export function DaySheet({ date, periods, readings, settings, onClose, onEdit }: Props) {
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
```

- [ ] **Step 2: Replace `src/ui/CalendarView.tsx`**

```tsx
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
```

- [ ] **Step 3: Type-check**

Run: `npx tsc --noEmit` (timeout 120 s)
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/ui
git commit -m "feat(ui): month calendar with heat cells and day detail sheet"
```

---

### Task 15: Add-reading flow (capture → crop → confirm)

**Files:**
- Create: `src/ocr/canvas.ts`, `src/ui/add/CropStep.tsx`, `src/ui/add/ConfirmStep.tsx`
- Modify: `src/ui/add/AddReading.tsx` (replace stub)

- [ ] **Step 1: Write `src/ocr/canvas.ts`**

```ts
import type { Crop } from '../domain/types';
import type { GrayImage } from './threshold';

const MAX_SIDE = 1600;

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Decodes a photo with EXIF orientation applied, downscaled to MAX_SIDE. */
export async function loadPhoto(file: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = canvas(bmp.width * scale, bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

/** Rotates clockwise by angleDeg onto an expanded white canvas (same contract as sharp.rotate). */
export function rotateCanvas(src: HTMLCanvasElement, angleDeg: number): HTMLCanvasElement {
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  const c = canvas(src.width * cos + src.height * sin, src.width * sin + src.height * cos);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(a);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Rotated, cropped (normalized to the rotated image), grayscale crop scaled to targetH. */
export function grayCrop(src: HTMLCanvasElement, angleDeg: number, crop: Crop, targetH = 200): GrayImage {
  const r = rotateCanvas(src, angleDeg);
  const sw = Math.max(1, crop.w * r.width);
  const sh = Math.max(1, crop.h * r.height);
  const out = canvas((sw / sh) * targetH, targetH);
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(r, crop.x * r.width, crop.y * r.height, sw, sh, 0, 0, out.width, out.height);
  const rgba = ctx.getImageData(0, 0, out.width, out.height).data;
  const data = new Uint8Array(out.width * out.height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
  return { data, width: out.width, height: out.height };
}

export function inkToCanvas(ink: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const c = canvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < ink.length; i++) {
    const v = ink[i] ? 0 : 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function thumbnail(src: HTMLCanvasElement, maxSide = 480): Promise<Blob | null> {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = canvas(src.width * s, src.height * s);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/jpeg', 0.72));
}
```

- [ ] **Step 2: Write `src/ui/add/CropStep.tsx`**

```tsx
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Crop } from '../../domain/types';
import { grayCrop, inkToCanvas, rotateCanvas } from '../../ocr/canvas';
import { decodeSevenSegment } from '../../ocr/segments';
import { adaptiveThreshold } from '../../ocr/threshold';

interface Props {
  photo: HTMLCanvasElement;
  angle: number;
  crop: Crop;
  onChange: (angle: number, crop: Crop) => void;
  onUse: () => void;
  onBack: () => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function CropStep({ photo, angle, crop, onChange, onUse, onBack }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const prevRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ mode: 'move' | 'resize'; x: number; y: number; start: Crop } | null>(null);
  const [reading, setReading] = useState('…');

  useEffect(() => {
    const r = rotateCanvas(photo, angle);
    const v = viewRef.current!;
    v.width = r.width;
    v.height = r.height;
    v.getContext('2d')!.drawImage(r, 0, 0);
  }, [photo, angle]);

  useEffect(() => {
    const t = setTimeout(() => {
      const g = grayCrop(photo, angle, crop);
      const ink = adaptiveThreshold(g, 0.6, 12);
      const out = inkToCanvas(ink, g.width, g.height);
      const p = prevRef.current!;
      p.width = out.width;
      p.height = out.height;
      p.getContext('2d')!.drawImage(out, 0, 0);
      setReading(decodeSevenSegment(ink, g.width, g.height).text || '—');
    }, 120);
    return () => clearTimeout(t);
  }, [photo, angle, crop]);

  const down = (mode: 'move' | 'resize') => (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: crop };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const rect = wrapRef.current!.getBoundingClientRect();
    const dx = (e.clientX - d.x) / rect.width;
    const dy = (e.clientY - d.y) / rect.height;
    const s = d.start;
    const next =
      d.mode === 'move'
        ? { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) }
        : { ...s, w: clamp(s.w + dx, 0.05, 1 - s.x), h: clamp(s.h + dy, 0.03, 1 - s.y) };
    onChange(angle, next);
  };
  const up = () => {
    drag.current = null;
  };

  return (
    <div className="stack">
      <h1>Frame the kWh number</h1>
      <p className="muted">Use the slider to level the display, then fit the box around the big number with a little margin on every side. This framing is remembered for next time.</p>
      <div className="crop-wrap" ref={wrapRef} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <canvas ref={viewRef} />
        <div
          className="crop-box"
          style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
          onPointerDown={down('move')}
        >
          <div className="crop-handle" onPointerDown={down('resize')} aria-label="Resize box" />
        </div>
      </div>
      <label className="field">
        <span>Tilt {angle.toFixed(1)}°</span>
        <input type="range" min={-45} max={45} step={0.5} value={angle} onChange={(e) => onChange(Number(e.target.value), crop)} />
      </label>
      <div className="card preview">
        <canvas ref={prevRef} />
        <div>
          <small className="muted">Reads as</small>
          <div className="read">{reading}</div>
        </div>
      </div>
      <div className="row">
        <button className="btn grow" onClick={onBack}>Back</button>
        <button className="btn primary grow" onClick={onUse}>Use this</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Write `src/ui/add/ConfirmStep.tsx`**

```tsx
import { useMemo, useState } from 'react';
import { newId, saveReading } from '../../data/db';
import { fromLocalInput, toLocalInput } from '../../domain/dates';
import { previousReading } from '../../domain/periods';
import type { Reading, Settings } from '../../domain/types';
import { thumbnail } from '../../ocr/canvas';
import { checkPlausibility, parseMeterText } from '../../ocr/parse';
import type { ReadResult } from '../../ocr/vote';

interface Props {
  readings: Reading[];
  settings: Settings;
  editing: Reading | null;
  ocr: ReadResult | null;
  photo: HTMLCanvasElement | null;
  takenAt: string;
  onDone: () => void;
  onRetake?: () => void;
}

export function ConfirmStep({ readings, editing, ocr, photo, takenAt, onDone, onRetake }: Props) {
  const parsed = useMemo(() => parseMeterText(ocr?.value ?? null), [ocr]);
  const lastSetpoint = useMemo(() => [...readings].reverse().find((r) => r.acSetpoint !== null)?.acSetpoint ?? null, [readings]);

  const [kwh, setKwh] = useState(editing ? String(editing.kWh) : parsed.kWh !== null ? parsed.kWh.toFixed(3) : '');
  const [when, setWhen] = useState(toLocalInput(editing?.takenAt ?? takenAt));
  const [setpoint, setSetpoint] = useState(editing ? (editing.acSetpoint?.toString() ?? '') : (lastSetpoint?.toString() ?? ''));
  const [note, setNote] = useState(editing?.note ?? '');
  const [isReset, setIsReset] = useState(editing?.isReset ?? false);
  const [saving, setSaving] = useState(false);

  const value = Number(kwh.replace(',', '.'));
  const valid = kwh.trim() !== '' && Number.isFinite(value) && value >= 0;
  const takenAtISO = when ? fromLocalInput(when) : takenAt;
  const prev = previousReading(readings, takenAtISO, editing?.id);
  const flags = valid ? checkPlausibility(value, prev, takenAtISO) : [];
  const lower = flags.includes('lower-than-previous');

  const ocrNotes: string[] = [];
  if (!editing && ocr) {
    if (!ocr.value) ocrNotes.push("Couldn't read the display. Type the number.");
    else if (ocr.uncertain) ocrNotes.push('Low-confidence read. Please double-check the digits.');
    if (parsed.decimalInserted) ocrNotes.push('The decimal point was added automatically.');
  }

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    const timeChanged = !editing || editing.takenAt !== takenAtISO;
    const r: Reading = {
      id: editing?.id ?? newId(),
      takenAt: takenAtISO,
      kWh: value,
      acSetpoint: setpoint.trim() === '' ? null : Number(setpoint.replace(',', '.')),
      outdoorAvg: timeChanged ? null : (editing?.outdoorAvg ?? null),
      outdoorMax: timeChanged ? null : (editing?.outdoorMax ?? null),
      photoThumb: photo ? await thumbnail(photo) : (editing?.photoThumb ?? null),
      note: note.trim(),
      isReset,
    };
    await saveReading(r);
    if (editing && timeChanged) {
      const next = readings
        .filter((x) => x.id !== r.id && Date.parse(x.takenAt) > Date.parse(takenAtISO))
        .sort((a, b) => Date.parse(a.takenAt) - Date.parse(b.takenAt))[0];
      if (next) await saveReading({ ...next, outdoorAvg: null, outdoorMax: null });
    }
    onDone();
  };

  return (
    <div className="stack">
      <h1>{editing ? 'Edit reading' : 'Confirm reading'}</h1>
      <label className="field">
        <span>Meter reading (kWh)</span>
        <input
          className={`big${flags.length || ocrNotes.length ? ' flagged' : ''}`}
          inputMode="decimal"
          value={kwh}
          onChange={(e) => setKwh(e.target.value)}
          placeholder="0.000"
        />
      </label>
      {!editing && ocr && ocr.candidates.length > 1 && (
        <div>
          <small className="muted">Other possible reads</small>
          <div className="chips">
            {ocr.candidates.map((c) => (
              <button
                key={c.text}
                className="chip"
                onClick={() => {
                  const v = parseMeterText(c.text).kWh;
                  if (v !== null) setKwh(v.toFixed(3));
                }}
              >
                {c.text} <small>×{c.votes}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {ocrNotes.map((n) => <p key={n} className="flag">{n}</p>)}
      {lower && prev && (
        <p className="flag">Lower than the previous reading ({prev.kWh.toFixed(3)}). Tick “meter was reset” if it was; otherwise fix the number.</p>
      )}
      {flags.includes('too-large-jump') && prev && (
        <p className="flag">That's {(value - prev.kWh).toFixed(2)} kWh since the last reading. Double-check the digits.</p>
      )}
      {valid && prev && (!lower || isReset) && (
        <p className="muted">Usage since last reading: <b className="num">{(isReset ? value : value - prev.kWh).toFixed(3)} kWh</b></p>
      )}
      {valid && !prev && <p className="muted">This is your starting point. Usage appears from the next reading.</p>}
      <label className="field">
        <span>Taken at</span>
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </label>
      <label className="field">
        <span>AC thermostat setting (°C)</span>
        <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 24" />
      </label>
      <label className="field">
        <span>Note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. fan mode, window open" />
      </label>
      <label className="check">
        <input type="checkbox" checked={isReset} onChange={(e) => setIsReset(e.target.checked)} />
        <span>Meter was reset before this reading</span>
      </label>
      <div className="row">
        {onRetake && <button className="btn grow" onClick={onRetake}>Retake</button>}
        {editing && <button className="btn grow" onClick={onDone}>Cancel</button>}
        <button className="btn primary grow" disabled={!valid || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Replace `src/ui/add/AddReading.tsx`**

```tsx
import { useRef, useState } from 'react';
import { saveSettings } from '../../data/db';
import type { Crop, Reading, Settings } from '../../domain/types';
import { grayCrop, loadPhoto } from '../../ocr/canvas';
import { readMeter, type ReadResult } from '../../ocr/vote';
import { ConfirmStep } from './ConfirmStep';
import { CropStep } from './CropStep';

interface Props {
  readings: Reading[];
  settings: Settings;
  editing: Reading | null;
  onDone: () => void;
}

type Step = 'capture' | 'crop' | 'reading' | 'confirm';

export function AddReading({ readings, settings, editing, onDone }: Props) {
  const [step, setStep] = useState<Step>(editing ? 'confirm' : 'capture');
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [angle, setAngle] = useState(settings.ocr.angle);
  const [crop, setCrop] = useState<Crop>(settings.ocr.crop);
  const [ocr, setOcr] = useState<ReadResult | null>(null);
  const [error, setError] = useState('');
  const takenAt = useRef(new Date().toISOString());

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      takenAt.current = new Date(file.lastModified || Date.now()).toISOString();
      setPhoto(await loadPhoto(file));
      setStep('crop');
    } catch {
      setError('Could not open that image. Try another photo.');
    }
  };

  const runOcr = async () => {
    if (!photo) return;
    setStep('reading');
    await saveSettings({ ocr: { angle, crop } });
    await new Promise((r) => setTimeout(r, 30)); // let "Reading…" paint before the CPU-heavy vote
    setOcr(readMeter((a) => grayCrop(photo, a, crop), angle));
    setStep('confirm');
  };

  if (step === 'capture') {
    return (
      <div className="stack">
        <h1>New reading</h1>
        <p className="muted">Photograph the submeter straight on, close enough that the kWh number fills a good part of the frame.</p>
        <label className="btn primary block">
          Take photo
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <label className="btn block">
          Choose from gallery
          <input type="file" accept="image/*" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <button className="btn block" onClick={() => setStep('confirm')}>Enter manually</button>
        {error && <p className="flag">{error}</p>}
      </div>
    );
  }

  if (step === 'crop' && photo) {
    return (
      <CropStep
        photo={photo}
        angle={angle}
        crop={crop}
        onChange={(a, c) => {
          setAngle(a);
          setCrop(c);
        }}
        onUse={() => void runOcr()}
        onBack={() => setStep('capture')}
      />
    );
  }

  if (step === 'reading') return <p className="muted">Reading the display…</p>;

  return (
    <ConfirmStep
      readings={readings}
      settings={settings}
      editing={editing}
      ocr={ocr}
      photo={photo}
      takenAt={takenAt.current}
      onDone={onDone}
      onRetake={editing ? undefined : () => setStep('capture')}
    />
  );
}
```

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit` (timeout 120 s)
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/ocr src/ui
git commit -m "feat(ui): add-reading flow with crop/tilt framing, live OCR preview, confirm form"
```

---

### Task 16: Findings view with charts

**Files:**
- Modify: `src/ui/FindingsView.tsx` (replace stub)

- [ ] **Step 1: Replace `src/ui/FindingsView.tsx`**

```tsx
import { useMemo } from 'react';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Bar, Scatter } from 'react-chartjs-2';
import { dateKey } from '../domain/dates';
import { computeFindings, type ChartSpec } from '../domain/findings';
import { formatMoney } from '../domain/money';
import type { Period } from '../domain/periods';
import type { Settings } from '../domain/types';

ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Tooltip);

export function FindingsView({ periods, settings }: { periods: Period[]; settings: Settings }) {
  const findings = useMemo(
    () => computeFindings(periods, { pricePerKWh: settings.pricePerKWh, currency: settings.currency, today: dateKey(new Date()) }),
    [periods, settings.pricePerKWh, settings.currency],
  );
  const nights = periods.reduce((a, p) => a + p.nights, 0);
  const kWh = periods.reduce((a, p) => a + p.kWh, 0);

  return (
    <div>
      <h1>Findings</h1>
      <div className="stats">
        <div className="stat"><small>Nights logged</small><b>{nights}</b></div>
        <div className="stat"><small>Avg / night</small><b>{nights ? `${(kWh / nights).toFixed(2)} kWh` : '—'}</b></div>
        <div className="stat"><small>Total</small><b>{settings.pricePerKWh > 0 ? formatMoney(kWh * settings.pricePerKWh, settings.currency) : `${kWh.toFixed(1)} kWh`}</b></div>
      </div>
      {findings.length === 0 && (
        <div className="empty">
          Findings appear as data builds up: at least 3 nights per AC setting to compare settings, and 5 nights with outdoor temperatures for the heat trend.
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
  );
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit` (timeout 120 s)
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/ui
git commit -m "feat(ui): findings view with summary tiles and charts"
```

---

### Task 17: Settings view

**Files:**
- Modify: `src/ui/SettingsView.tsx` (replace stub)

- [ ] **Step 1: Replace `src/ui/SettingsView.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { putReadings, replaceAllReadings, saveSettings } from '../data/db';
import { fromBackup, parseBackup, toBackup, type BackupFile } from '../data/backup';
import { geocode } from '../data/weather';
import { dateKey } from '../domain/dates';
import { DEFAULT_SETTINGS, type GeoLocation, type Reading, type Settings } from '../domain/types';

export function SettingsView({ readings, settings }: { readings: Reading[]; settings: Settings }) {
  const [price, setPrice] = useState(settings.pricePerKWh ? String(settings.pricePerKWh) : '');
  const [currency, setCurrency] = useState(settings.currency);
  const [city, setCity] = useState('');
  const [results, setResults] = useState<GeoLocation[]>([]);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [msg, setMsg] = useState('');
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  const savePrice = async () => {
    await saveSettings({
      pricePerKWh: Number(price.replace(',', '.')) || 0,
      currency: currency.trim().toUpperCase() || DEFAULT_SETTINGS.currency,
    });
    setMsg('Price saved.');
  };

  const useGps = () => {
    if (!navigator.geolocation) {
      setMsg('Location is not available on this device. Search for your city instead.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void saveSettings({ location: { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Current location' } });
        setMsg('Location saved.');
      },
      () => setMsg('Location permission denied. Search for your city instead.'),
      { enableHighAccuracy: false, timeout: 15000 },
    );
  };

  const search = async () => {
    setMsg('');
    try {
      const r = await geocode(city.trim());
      setResults(r);
      if (!r.length) setMsg('No matches.');
    } catch {
      setMsg('Search failed. Are you online?');
    }
  };

  const exportData = async () => {
    const file = await toBackup(readings, settings);
    const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `ac-meter-backup-${dateKey(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    await saveSettings({ lastBackupAt: new Date().toISOString() });
    setMsg('Backup downloaded.');
  };

  const pickImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      setPending(parseBackup(await f.text()));
      setMsg('');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const applyImport = async (mode: 'replace' | 'merge') => {
    if (!pending) return;
    const incoming = fromBackup(pending);
    if (mode === 'replace') {
      await replaceAllReadings(incoming);
      await saveSettings(pending.settings);
    } else {
      await putReadings(incoming);
    }
    setMsg(`Imported ${incoming.length} readings (${mode}).`);
    setPending(null);
  };

  return (
    <div>
      <h1>Settings</h1>
      {msg && <p className="ok" role="status">{msg}</p>}

      <div className="card stack">
        <h2>Electricity price</h2>
        <div className="row">
          <label className="field grow"><span>Price per kWh</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 12.50" /></label>
          <label className="field" style={{ width: 96 }}><span>Currency</span><input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} /></label>
        </div>
        <button className="btn primary block" onClick={() => void savePrice()}>Save price</button>
      </div>

      <div className="card stack">
        <h2>Location (for outdoor temperature)</h2>
        <p className="muted">{settings.location ? `Using: ${settings.location.label}` : 'Not set. Outdoor temperatures will not be fetched.'}</p>
        <button className="btn block" onClick={useGps}>Use my current location</button>
        <div className="row">
          <input className="grow" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Search city" onKeyDown={(e) => e.key === 'Enter' && void search()} />
          <button className="btn" onClick={() => void search()} disabled={!city.trim()}>Search</button>
        </div>
        {results.length > 0 && (
          <ul className="results">
            {results.map((r) => (
              <li key={`${r.lat},${r.lon}`}>
                <button className="btn block" onClick={() => { void saveSettings({ location: r }); setResults([]); setMsg(`Location set to ${r.label}.`); }}>{r.label}</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card stack">
        <h2>Backup</h2>
        <p className="muted">
          Data is stored only in this browser{persisted === true ? ' (protected from automatic cleanup)' : persisted === false ? ' and may be cleared if the phone runs low on space' : ''}.
          {settings.lastBackupAt ? ` Last backup: ${new Date(settings.lastBackupAt).toLocaleDateString()}.` : ' No backup yet.'}
        </p>
        <button className="btn primary block" onClick={() => void exportData()} disabled={!readings.length}>Export backup</button>
        <label className="btn block">
          Import backup…
          <input type="file" accept="application/json,.json" hidden onChange={(e) => void pickImport(e.target.files?.[0])} />
        </label>
        {pending && (
          <div className="stack">
            <p>Backup from {new Date(pending.exportedAt).toLocaleString()} with {pending.readings.length} readings.</p>
            <div className="row">
              <button className="btn danger grow" onClick={() => void applyImport('replace')}>Replace all</button>
              <button className="btn grow" onClick={() => void applyImport('merge')}>Merge</button>
            </div>
            <button className="btn block" onClick={() => setPending(null)}>Cancel</button>
          </div>
        )}
      </div>

      <div className="card stack">
        <h2>Meter reading</h2>
        <p className="muted">Saved framing: tilt {settings.ocr.angle.toFixed(1)}°. Reset it if the meter moved or readings keep failing.</p>
        <button className="btn block" onClick={() => { void saveSettings({ ocr: DEFAULT_SETTINGS.ocr }); setMsg('Framing reset.'); }}>Reset framing</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit` (timeout 120 s)
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/ui
git commit -m "feat(ui): settings (price, location, backup import/export, framing reset)"
```

---

### Task 18: Full verification and deploy prep

**Files:** none new (fixes only if verification finds problems)

- [ ] **Step 1: Run the whole test suite**

Run: `npx vitest run` (timeout 180 s)
Expected: all test files pass (dates, stats, periods, findings, threshold, segments, parse, db, weather, backup, ocr-fixture).

- [ ] **Step 2: Production build**

Run: `npm run build` (timeout 180 s)
Expected: `tsc` clean; `dist/` contains `index.html`, `manifest.webmanifest`, `sw.js`, icons.

- [ ] **Step 3: Manual browser pass**

Start the preview server in the background, logging to a file:
`npx vite preview --port 4173 > preview.log 2>&1` (run_in_background; record the task ID)

Check in a phone-sized browser window (390×844) at http://localhost:4173:
1. Calendar renders with an empty state and no console errors.
2. Add → Choose from gallery → `tests/fixtures/meter-5688.jpg`. In the crop step, set tilt to about 16° and frame the kWh row. The preview should read `5.688`. "Use this" pre-fills `5.688`.
3. Save with AC 24. The calendar shows a dot (starting point). Add a manual reading of 6.500 taken the next morning. The calendar shows 0.81 on the first night, and the day sheet shows usage, the photo and the edit/delete buttons.
4. Settings: set a price and currency. The calendar's cost tile updates. Search a city and set it. The outdoor temperature fills (or shows "pending" if offline).
5. Export a backup, delete a reading, import the backup with merge, and confirm the reading is back.
6. Dark mode (OS setting) keeps all text readable.

Stop the preview server (TaskStop with the recorded ID) and delete `preview.log`.

- [ ] **Step 4: Commit any fixes**

```bash
git add -A
git commit -m "fix: issues found in verification pass"
```
(Skip if nothing changed.)

- [ ] **Step 5: Deploy to Vercel (needs the user, outward-facing)**

Ask the user before deploying. They log in themselves: `! npx vercel login`. Then:
`npx vercel --prod` (accept the detected Vite settings). Report the production URL. On the phone,
open it in Safari or Chrome → Share/menu → "Add to Home Screen".

---

## Self-review notes

- **Spec coverage:**
  - Reading routine and OCR: Tasks 6–9 and 15.
  - Calendar with detail: Task 14.
  - Per-night and daily consumption: Tasks 4 and 14.
  - AC setting and outdoor temperature: Tasks 11 and 15.
  - Cost: Tasks 3, 5, 14 and 17.
  - Findings 1–6: Tasks 5 and 16.
  - PWA on Vercel: Tasks 1 and 18.
  - On-device storage and backup: Tasks 10, 12 and 17.
  - Error handling: OCR fallback to manual entry (Task 15), persist request (Task 10), weather retry (Tasks 11 and 13), import validation (Task 12).
- **Spec deviation:** the night rule changed to the 03:00 anchor (Task 1, Step 7 updates the spec).
- **Type consistency:**
  - `Period.dates`, `nightDate` and `nights` are used the same way in findings and calendar.
  - `ReadResult.uncertain` and `candidates` are used in ConfirmStep.
  - `GrayImage` comes from `threshold.ts` everywhere.
  - `periodsByDate` returns `Map<string, Period[]>`, and the calendar sums the shares.
