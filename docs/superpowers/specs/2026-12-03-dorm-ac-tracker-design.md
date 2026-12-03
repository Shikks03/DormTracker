# Dorm AC Submeter Tracker — Design

Date: 2026-12-03
Status: Approved (pending written-spec review)

## Purpose

Track the electricity used by a dorm air conditioner, which is plugged into a plug-in
energy-monitor submeter. Once a day the user photographs the meter's LCD. The app reads
the cumulative kWh with on-device OCR and logs it with the AC thermostat setting and
the outdoor temperature. It then shows per-night usage on a calendar and plain-language
findings, such as how the AC setting and outdoor heat affect usage and cost.

## The meter

A plug-in energy monitor with an LCD in three rows:

| Row | Example | Meaning | Used by app |
|-----|---------|---------|-------------|
| Top | `08:01` (shown as `0801`) | Meter clock | No (phone time is authoritative) |
| Middle | `5.688` + `KWh` | Cumulative energy since last reset | **Yes, primary value** |
| Bottom | `0` + `DAY` | Days counter | No |

Buttons: FUNCTION, COST, RESET, UP, DOWN. The meter can be reset, either with the
button or by losing power, so the kWh value may drop.

## Requirements

1. **Reading routine:** one photo per day, taken either right after an AC session or just
   before the next one. Each reading closes one usage period.
2. **OCR:** runs on the device; nothing is uploaded. A confirm/edit screen always appears before saving.
3. **Calendar:** a month view showing usage per night. Tapping a day shows its details.
4. **Consumption:** per night/period kWh and cost, plus weekly and monthly totals.
5. **Temperature:** the user enters the AC thermostat setting. The outdoor temperature is fetched
   automatically from Open-Meteo for the period.
6. **Cost:** the user sets a price per kWh and a currency in Settings.
7. **Findings:** statistics and insights derived from the logged data.
8. **Platform:** an installable PWA, used mainly on a phone, hosted on Vercel as a static site.
9. **Storage:** on the device only (IndexedDB), with JSON export/import for backup.

## Non-goals (YAGNI)

- No backend, accounts, or multi-device sync.
- No cloud OCR or AI APIs.
- No reading of the meter's clock or DAY counter.
- No multiple meters or appliances.
- No push notifications or reminders (possible later).

## Tech stack

- **Vite + React + TypeScript**: static build deployed to Vercel with no config.
- **vite-plugin-pwa**: manifest, service worker, offline caching (including OCR model files).
- **Dexie**: IndexedDB wrapper for readings and settings.
- **Tesseract.js**: OCR engine, with a seven-segment-trained traineddata model, self-hosted
  in `/public` so it works offline and is cached by the service worker.
- **Chart.js** (via react-chartjs-2): bar and scatter-with-trend-line charts for findings.
- **Vitest**: unit tests.

## Architecture

Units, each with one purpose:

```
src/
  domain/          pure TypeScript, no React, no IO — fully unit-tested
    periods.ts     readings -> usage periods (deltas, resets, night assignment, gaps)
    findings.ts    periods -> findings (setpoint comparison, temp regression, trends, cost)
    money.ts       kWh -> cost formatting
  ocr/
    preprocess.ts  crop, grayscale, contrast stretch, adaptive threshold, deskew (canvas)
    recognize.ts   Tesseract worker wrapper; returns { text, confidence }
    parse.ts       raw text -> kWh number + plausibility checks against previous reading
  data/
    db.ts          Dexie schema + typed accessors
    backup.ts      JSON export/import
    weather.ts     Open-Meteo fetch for a time window -> { avg, max }
  ui/
    CalendarView, DayDetailSheet, AddReadingFlow (capture -> crop -> confirm),
    FindingsView, SettingsView, App shell with bottom tab bar
```

Data flows one way: `db` (readings) → `domain/periods` → `domain/findings` → UI.
Periods and findings are **derived**, never stored, so editing or deleting a reading
can never leave stale totals.

## Data model

```ts
Reading {
  id: string
  takenAt: string        // ISO timestamp (phone time, editable on confirm screen)
  kWh: number            // cumulative meter value
  acSetpoint: number | null   // °C, user-entered
  outdoorAvg: number | null   // °C, filled by weather fetch for the closed period
  outdoorMax: number | null
  photoThumb: Blob | null     // small JPEG (~50 KB) for the detail sheet
  note: string
  isReset: boolean       // meter was reset before this reading
}

Settings {
  pricePerKWh: number
  currency: string       // e.g. "PHP", displayed with Intl.NumberFormat
  location: { lat, lon, label } | null
  ocrCrop: { x, y, w, h } | null   // normalized 0–1 crop box, remembered
}
```

## Calculation rules (`domain/periods.ts`)

Readings are sorted by `takenAt`. Each reading after the first creates a **Period**
covering the time from the previous reading to this one.

- **Delta:** `kWh - prev.kWh`.
- **Reset:** if `isReset` is true, or `kWh < prev.kWh`, the delta is `kWh` (counted from zero).
  When the app detects a drop, the confirm screen asks the user to confirm it was a reset.
- **Night assignment:** a period is attributed to a calendar date. If the closing reading
  was taken before 12:00, it is attributed to the previous date (the night it covered).
  Otherwise it goes to the same date.
- **Gaps:** if a period covers more than one night (the user skipped days), it spans
  `nights = max(1, round(hours / 24))`. The calendar shows it as a bracketed multi-day
  period. Averages use `delta / nights` per night.
- **Cost:** `delta × pricePerKWh`.
- The AC setpoint and outdoor temperatures come from the closing reading.

## Outdoor temperature (`data/weather.ts`)

- Open-Meteo hourly `temperature_2m` for the saved location, covering
  `[prev.takenAt, reading.takenAt]`. Returns the average and maximum.
- Uses the forecast endpoint with `past_days` for recent periods and the archive
  endpoint for older ones.
- Runs after a reading is saved. If offline or on failure, the fields stay null and the
  fetch is retried on the next app open.
- Location is set once in Settings, either from browser geolocation or a typed city via
  Open-Meteo geocoding. If no location is set, the temperature features show a prompt.

## OCR pipeline

1. **Capture:** `<input type="file" accept="image/*" capture="environment">`, which opens the
   camera, or the user picks from the gallery.
2. **Crop:** the user adjusts a box around the large kWh digits. The box is remembered in
   settings, so later readings only need a quick check.
3. **Preprocess (canvas):** grayscale, contrast stretch, adaptive threshold (LCD
   digits dark on a light background), small rotation correction, upscale ~2×.
4. **Recognize:** Tesseract.js with the seven-segment model and a whitelist of
   `0123456789.`. Page segmentation is set to single line.
5. **Parse + plausibility** (`ocr/parse.ts`):
   - Must match `^\d{1,5}\.\d{1,3}$`. If the decimal point is missing and the result has
     4 digits, a decimal is inserted after the first digit, which matches this meter's
     `X.XXX` format; that assumption is noted in the UI.
   - Must be ≥ the previous reading. If it's lower, the user is asked whether the meter was reset.
   - Delta must be ≤ 30 kWh per elapsed day. Otherwise the value is flagged.
6. **Confirm screen:** shows the cropped image next to the editable kWh value.
   Flagged or low-confidence values are highlighted. The user also enters the AC setting
   (the last value is prefilled) and an optional note, then saves.

**Risk and fallback:** Tesseract seven-segment models are community-trained, and the
specific model must be verified as available and accurate during implementation. The
sample photo is the acceptance test. If accuracy is poor, replace step 4 with a custom
seven-segment classifier: split the thresholded crop into digit columns, sample the 7
segment regions per digit, and map segment patterns to digits. This works reliably for a
single fixed display. The rest of the pipeline is unchanged.

## Screens

- **Calendar (home):** a month grid with prev/next navigation. Each day cell shows the
  night's kWh, a heat colour scaled to the user's own min/max, and a small AC-setpoint badge.
  Multi-night periods are drawn as a bracket. A header shows the month's total kWh,
  total cost, and average per night.
- **Day detail sheet:** photo thumbnail, opening and closing readings, period length
  (hours/nights), kWh, cost, AC setting, outdoor average and max, and note. It has
  Edit and Delete actions.
- **Add reading:** capture → crop → confirm, as above. It's reached from a prominent
  button in the tab bar.
- **Findings:** see below.
- **Settings:** price, currency, location, export/import JSON, OCR crop reset,
  and manual entry (add a reading without a photo).

## Findings (`domain/findings.ts`)

Each finding has a title, a one-sentence plain-language result, the sample size
("based on N nights"), and an optional chart. A finding stays hidden until it has
enough data: at least 3 nights per group being compared, and at least 5 nights for
regressions.

1. **AC setting comparison:** average kWh and cost per night grouped by setpoint.
   Example result: "Nights at 24°C used 18% less than at 22°C." Shown as a bar chart.
2. **Outdoor heat effect:** linear regression of kWh/night against outdoor average temperature.
   Reports the slope ("each +1°C outside ≈ +0.12 kWh") and R² in plain words
   (weak/moderate/strong). Shown as a scatter plot with a trend line.
3. **Setting vs heat, combined:** for nights with similar outdoor temperatures (±1.5°C
   bands), compares setpoints, so a hot night doesn't get blamed on the AC setting.
   Only shown when there's enough data.
4. **Trend:** this week's average vs last week's, and this month vs last month.
5. **Extremes:** the best and worst nights, with their setting and outdoor temperature.
6. **Cost:** month-to-date cost and a projected month-end cost
   (average per night × days in the month).

## Error handling

- OCR failure or an unreadable image: the confirm screen opens with an empty kWh field
  for manual entry. The app never blocks saving.
- Storage: request `navigator.storage.persist()` on first save, and nudge the user to
  export a backup every 14 days.
- Weather fetch failure: fields stay null and are retried later. Findings skip nights
  without temperatures.
- Import: validate the JSON shape and version. The user chooses whether to replace or
  merge, and duplicates are matched by `id`.

## Testing

- **Unit (Vitest):** `periods.ts` covers deltas, resets (explicit and detected), the noon
  night-assignment boundary, multi-night gaps, and edits reordering readings.
  `findings.ts` covers grouping, regression maths, and minimum-sample hiding. `parse.ts`
  covers regex, decimal insertion, and plausibility flags.
- **OCR acceptance:** the sample meter photo is stored as a fixture in
  `tests/fixtures/meter-5688.jpg`, and the expected reading is `5.688`. Further
  photos can be added to the fixture set over time.
- **Manual:** install the PWA on a phone, use it offline, capture with the camera, and export/import.

## Deployment

- Vercel static deployment of the Vite `dist/` output, with an SPA rewrite to
  `index.html`.
- OCR model and Tesseract core/worker files are self-hosted under `/public`. No
  third-party CDN is used at runtime.
