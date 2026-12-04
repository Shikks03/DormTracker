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
- **vite-plugin-pwa**: manifest, service worker, offline caching.
- **Dexie**: IndexedDB wrapper for readings and settings.
- **Custom seven-segment decoder** (plain TypeScript, no OCR library). See the OCR spike result below.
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
    threshold.ts   adaptive (local-mean) threshold -> ink mask
    components.ts  connected components
    segments.ts    ink mask -> digit string (deslant, group digits, sample 7 segment zones)
    vote.ts        majority vote over several rotation angles and threshold settings
    canvas.ts      browser adapter: load photo, rotate, crop, grayscale, thumbnail
    parse.ts       digit string -> kWh number + plausibility checks against previous reading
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
  ocr: { angle: number, crop: { x, y, w, h } }  // rotation (deg) + crop normalized 0–1 to the rotated image, remembered
  lastBackupAt: string | null
}
```

## Calculation rules (`domain/periods.ts`)

Readings are sorted by `takenAt`. Each reading after the first creates a **Period**
covering the time from the previous reading to this one.

- **Delta:** `kWh - prev.kWh`.
- **Reset:** if `isReset` is true, or `kWh < prev.kWh`, the delta is `kWh` (counted from zero).
  When the app detects a drop, the confirm screen asks the user to confirm it was a reset.
- **Night assignment (03:00 anchor):** night *D* is the night from the evening of *D* to the morning
  of *D+1*. Its anchor is 03:00 on *D+1*. A period covers every night whose anchor falls in
  `(start, end]`. This works for morning "after use" readings and evening "before use"
  readings alike. If no anchor falls inside (both readings on the same day), the period is
  daytime use, attributed to the date of the closing reading and counted as 1.
- **Gaps:** `nights = max(1, number of anchors)`. The period's `dates` lists every covered night,
  and `nightDate` is the last one. Averages use `kWh / nights` per night. A date can have more
  than one period (e.g. day use plus night use), so the calendar sums their per-night shares.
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

**Spike result (2026-12-04):** on the sample photo, Tesseract.js with the `ssd_int` seven-segment
model misread the digits (`5.61818`, 36% confidence), even on a clean binarized crop. A custom
decoder read `5.688` in 12 of 14 rotation/threshold votes. It was also correct on synthetic
digits 0–9, upright and slanted. That is why the pipeline below uses the custom decoder.

1. **Capture:** `<input type="file" accept="image/*" capture="environment">`, which opens the camera,
   or the user picks from the gallery. EXIF orientation is applied, and the photo is downscaled
   to a 1600 px long side.
2. **Rotate + crop:** an angle slider levels the display, and a draggable/resizable box goes around
   the large kWh digits with margin. A live preview shows the binarized crop and the decoded
   text. Angle and crop are remembered in settings.
3. **Threshold:** the crop is converted to grayscale at 200 px tall, then given an adaptive
   local-mean threshold (block = 0.6×height, C = 12). This handles the glare-to-shadow gradient
   across the LCD.
4. **Decode (`segments.ts`):** drop border-touching blobs, specks and long lines. Find the digit
   band. Estimate the italic slant from the tall segments and shear the image upright. Separate
   decimal dots (small, low blobs). Group the remaining segments into digits by x-overlap. A
   digit narrower than 0.3× its height is a "1". A digit with no left vertical segment (3, 7) is
   anchored to its right edge using the typical digit width. Then sample the 7 segment zones and
   map the on/off pattern to a digit.
5. **Vote (`vote.ts`):** decode at the saved angle ±0, 2, 4, 6° with two threshold settings
   (14 decodes). Only all-digit results count. The top result wins, and up to 3 candidates are
   returned. The result is flagged when the top two tie or the winner has under 40% of the votes.
6. **Parse + plausibility** (`ocr/parse.ts`):
   - Must match `^\d{1,5}\.\d{1,3}$`. If the decimal point is missing and the result has
     4 digits, a decimal is inserted after the first digit (this meter's `X.XXX` format).
   - Must be ≥ the previous reading. If it's lower, the user is asked whether the meter was reset.
   - Delta must be ≤ 30 kWh per elapsed day. Otherwise the value is flagged.
7. **Confirm screen:** shows the editable kWh value, tap-to-pick alternative candidates, and
   highlighted flags. The user also enters the AC setting (the last value is prefilled) and an
   optional note, then saves.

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
  `tests/fixtures/meter-5688.jpg`, and the expected reading is `5.688` by majority vote. The
  test is decoded in Node with `sharp` standing in for the canvas adapter. Further
  photos can be added to the fixture set over time.
- **Manual:** install the PWA on a phone, use it offline, capture with the camera, and export/import.

## Deployment

- Vercel static deployment of the Vite `dist/` output, with an SPA rewrite to
  `index.html`.
- No runtime third-party assets: the OCR is plain TypeScript bundled with the app. The only
  network calls are to Open-Meteo.
