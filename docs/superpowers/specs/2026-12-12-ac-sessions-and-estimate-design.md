# AC sessions, usage insights and tonight's estimate (Phase 1)

Date: 2026-12-12. Builds on `2026-12-03-dorm-ac-tracker-design.md` and `2026-12-05-calendar-add-and-night-ribbons-design.md`.
Status: approved. Plan: `docs/superpowers/plans/2026-12-12-ac-sessions-and-estimate.md`.

## Goals

1. Answer "how much does 23°C for N hours use and cost?" from the user's own data.
2. Show what drives usage: hours, starting the AC, and outdoor heat.
3. Collect accurate AC on/off times with little effort.

## Context that shaped the design

- The user nearly always uses one setting (23°C). Hours vary from night to night.
- The AC usually runs once, at night. Naps and weekend daytime use happen, but rarely.
- So hours can be studied now, but settings can't be compared until other settings have been tried. Estimates for untried settings must be labelled as rough guesses.

## Problems in the current app

- Findings compare kWh per *night* and ignore the hours, so long nights look like inefficient nights.
- Outdoor temperature is averaged over the whole time between two readings, including hours when the AC was off.
- A reading stores only one from/until pair, so a nap is counted as part of the night.
- The confirm screen silently copies the previous setting and times, so a forgotten edit saves wrong data.

## Roadmap

| Phase | Contents |
|---|---|
| **1 (this spec)** | AC sessions and on/off button, temperatures for AC hours, estimate card, updated findings |
| 2 | Comfort rating, "Try this tonight", comparison of settings |
| 3 | Unusual night alert, monthly budget |

Phases 2 and 3 each get their own spec. Setting changes during a night are out of scope.

## Data model

```ts
interface AcSession {
  id: string;
  startAt: string;            // ISO
  endAt: string | null;       // ISO; null = on with no planned off time; in the future = planned off time
  setpoint: number | null;    // °C
  outdoorAvg: number | null;  // °C over the session, filled by the weather sync
}
```

- **Running** means `startAt <= now` and (`endAt` is null or later than now). A planned off time needs no background work: once it passes, the session has simply ended.
- At most one session runs at a time, and sessions never overlap. `endAt` must be after `startAt`.
- Sessions are not linked to readings. They are matched to periods by time, so adding, moving or deleting a reading never leaves stale links.
- `Reading.acSetpoint` stays as a fallback for periods with no sessions. `Reading.acFrom` and `acUntil` stay in the type as deprecated fields, read only by the conversion below.

### Storage and conversion

Dexie version 2 adds `sessions: 'id, startAt'`. Its upgrade step converts the old on/off times using a pure function, `legacySessions(readings)`:

- For each reading that closes a period and has both times, create one session for each night in `period.dates`.
- For night *D*, `acFrom` falls on *D* if it is 12:00 or later, otherwise on *D+1*. For a same-day period it falls on that date.
- The session ends at the first `acUntil` after its start. Equal times mean 24 hours.
- Each session is clipped to its period, which also prevents overlaps. Empty results are dropped.
- `setpoint` comes from the reading. The id is `legacy-<readingId>-<night>`, so converting the same data twice creates no duplicates.

The old fields are left in the stored readings, so the conversion destroys nothing.

### Backup

- Exports use `version: 2` and add `sessions`.
- Version 1 files still import, and their times go through `legacySessions`. Version 2 files are never converted.
- **Replace** replaces readings and sessions in one transaction. **Merge** matches by `id` and skips an incoming session that overlaps an existing one with a different id. Sessions converted from a version 1 file never replace an existing session with the same id, because the user may have corrected it since. The result message says how many were skipped.

## AC button

A card at the top of the calendar screen:

- **Off:** shows the setting (from the latest session, then the latest reading), an optional planned off time, and **AC on**. With no earlier setting, the user must enter one before turning it on.
- **On:** shows "On since 10:41 PM · 23°C", the planned off time if set, and the usage so far when an estimate is available. **AC off** sets `endAt` to now, or removes the session if it lasted under a minute, since that is a mis-tap. **Edit** opens the session editor, for example if the AC was started earlier.
- **Forgotten:** if a session with no off time started over 14 hours ago, the card asks "Is the AC still on?" with **Still on** (hides the question until the app is next opened) and **Set off time**.

The setting must be from 10 to 35°C. **Set off time** opens the session editor ready for an off time.

The **session editor** has start, end, setting and delete. Deleting needs a second tap. A converted session without a setting can be saved without one. It shows an error if the end is not after the start, the start is in the future, or the session overlaps another one. A session cannot start in the future; only its planned off time can be. It is also available from the day sheet, which lists the sessions in each period and has an **Add AC time** button.

## Adding a reading

- The from/until inputs are replaced by a list of the sessions since the previous reading. The list updates when the reading's time changes.
- If a covered night has no session, the screen asks when the AC ran and offers **Add AC time** and **Same as last night**. The second copies the clock times and setting of the latest session that started between 18:00 and 03:00. It fills the latest covered night that has no session. It copies only a session that has ended, never one still running or with no off time.
- Nothing is prefilled without a tap. The reading can still be saved with no sessions.
- The AC setting field appears only when there are no sessions, and starts empty.
- Session changes on this screen are drafts. They are saved with the reading in one transaction, or discarded on Cancel.
- The first reading has no period, so it shows no session list.

## Outdoor temperature

- The weather sync also fills `outdoorAvg` for ended sessions that don't have it.
- The time range is widened to whole hours (start rounded down, end rounded up), so a 40-minute nap still gets a value.
- Changing a session's start or end clears its `outdoorAvg`, so it is fetched again.
- `Reading.outdoorAvg` and `outdoorMax` keep their current meaning and are shown only as whole-period information.
- Failed or offline fetches stay null and are retried, as they are now.

## From periods to usable data

`buildObservations(periods, sessions)` returns one observation per usable period, plus the excluded periods with reasons.

```ts
interface Observation {
  periodId: string; nightDate: string; nights: number;
  kWh: number;
  hours: number;           // AC hours inside the period
  starts: number;          // sessions that started inside the period
  setpoint: number;
  outdoor: number | null;  // average of session temperatures, weighted by hours
}
```

- A session running when a photo is taken has its hours split between the two periods. The start counts only in the period where it happened, with period time treated as `[start, end)`.
- A period is excluded, using the first reason that applies:

| Reason | Condition |
|---|---|
| Meter reset | `period.reset` is true, because usage before the reset is lost |
| Missing AC times | A covered night *D* has no session overlapping 18:00 on *D* to 12:00 on *D+1*, so an afternoon nap alone does not count. A same-day period needs at least one session |
| Unfinished session | A session has no off time and started over 14 hours before the closing reading |
| Too little AC use | The AC ran for under 30 minutes inside the period, for example the few minutes between a morning photo and switching it off. Meter rounding would swamp the result |
| No or mixed setting | The sessions have different settings, or any has none |

Findings shows the result, for example "2 readings left out: 1 without AC times, 1 meter reset".

## Estimate model

Pure TypeScript in `domain/model.ts`. It is fitted to the observations at one setting. Thresholds count observations, so a multi-night reading counts once.

| Level | Formula | Needs |
|---|---|---|
| Average | `kWh = r × hours` | 3 observations |
| Start + hours | `kWh = a × starts + b × hours` | 6, with hours per start varying by at least 2 h |
| Heat | adds `c × hours × (outdoor − mean outdoor)` | 10 with temperatures, varying by at least 2°C |

- Hours per start ignore periods where the AC was already on and never started, unless there are no others.
- `r` is total kWh divided by total hours. The other levels use least squares. A level is rejected if `a < 0`, `b <= 0` or `c < 0`, or if the fit has no unique solution.
- **Choosing a level:** predict each observation from a model fitted to all the others. The error is the total absolute miss divided by total hours. Start + hours replaces Average only if its error is at least 5% lower. The heat term is then added to the winner under the same rule, with both compared on the observations that have temperatures. If the heat term is added to Average, the starting cost is tried once more, because changing weather can hide it until heat is accounted for.
- **Range:** the 80th percentile (nearest rank) of absolute miss per hour from those same predictions, multiplied by the requested hours. The lower end never goes below 0.
- **Estimating:** uses one start, the requested hours, and the outdoor temperature if the heat term is in use. With no temperature available, the heat term is left out.

### Settings with fewer than 3 observations

- The **reference setting** is the one with the most observations. Ties go to the most recently used.
- If the reference model has the heat term and the requested setting is within 3°C of it, the app assumes that 1°C on the thermostat equals 1°C outdoors: `estimate(S, T) = reference(T + reference setting − S)`.
- The result is labelled "Rough guess: you have N nights at 25°C" and shows no range, because the app can't measure how wrong it might be.
- Otherwise the card says "Not enough data for 25°C. Use it for 3 nights to get an estimate."

## Estimate card

At the top of Findings, with a setting and hours. They start at the reference setting and the median hours per start.

> **23°C for 8 h: about 2.9 kWh, ₱36**
> Usually 2.5 to 3.3 kWh. Based on 12 nights.

- Cost is left out when no price is set. "Nights" is the sum of nights across the observations used.
- If the heat term is in use, the card fetches tonight's hourly forecast from Open-Meteo and averages it over the planned hours. The start is the clock time of the latest night session (22:00 if there is none), or now if that time has passed tonight or the AC is running. The card states both: "Assumes a 10:30 PM start and 27°C outside (forecast)."
- The forecast is kept in memory for one hour. If it can't be fetched, the card uses the average of the last 3 observations with temperatures and says "recent nights".
- It warns when the hours are outside the logged range, or the outdoor temperature is outside the range the model has seen.
- Under 3 observations, it shows how many more readings with AC times are needed.

The "usage so far" on the AC button card uses the same model with the elapsed hours, at the average outdoor temperature.

## Findings

| Finding | Change |
|---|---|
| Cost per hour (new) | For the reference setting. Average level: "At 23°C the AC uses about 0.36 kWh per hour." With start cost: "Each extra hour adds about 0.31 kWh (₱3.90). Starting the AC adds about 0.40 kWh." Scatter of kWh against hours, with the fitted line, for single-start observations |
| AC setting | Compares kWh per AC hour. Needs 3 observations per setting |
| Outdoor heat | kWh per AC hour against temperature during AC hours, for the reference setting only. Needs 5 observations |
| Setting at similar heat | Same bands as now, using kWh per AC hour. Needs 2 observations per setting in a band |
| Trend, best and worst, cost | Calculated as now. Best and worst shows the AC-hours temperature when available |

The first four stay hidden until they have enough usable observations. They no longer fall back to kWh per night.

In the calendar and day sheet, a period's setting is the one with the most AC hours, or the reading's `acSetpoint` if there are no sessions. The day sheet shows total AC hours and, from 30 minutes of AC, kWh per AC hour, but only when the period is complete: no meter reset and no night without AC times. Otherwise the kWh would not match the hours.

## Code structure

```
src/domain/sessions.ts        running state, overlap check, clipping, "same as last night"
src/domain/legacySessions.ts  old on/off times -> sessions (replaces acHours.ts)
src/domain/observations.ts    periods + sessions -> observations and exclusions
src/domain/model.ts           fitting, level choice, range, estimate
src/domain/findings.ts        takes periods and observations
src/data/db.ts                version 2, session reads and writes, combined save
src/data/backup.ts            version 2 format, version 1 import
src/data/weather.ts           forecast request
src/data/weatherSync.ts       fills session temperatures
src/ui/AcCard.tsx, SessionEditor.tsx, SessionRow.tsx, EstimateCard.tsx, useNow.ts
```

Observations and models are derived from stored data with `useMemo`, like periods, and never stored. No new dependencies.

## Testing

- **Model:** made-up nights with known start, hourly and heat costs are recovered. Noise alone does not move the model up a level. Each threshold is tested just below and at its limit, along with negative coefficients, hours that don't vary, missing temperatures, and the rough guess with its 3°C limit.
- **Observations:** a night, a nap plus a night, a photo taken while the AC is on, a multi-night gap with and without every session, and each exclusion reason.
- **Conversion:** crossing midnight, a start after midnight, multiple nights, clipping, and running it twice. A version 1 database opens as version 2 with its readings intact.
- **Backup:** version 2 round trip, version 1 import, and merging with overlapping sessions. Version 3 is rejected.
- **Weather:** sessions under an hour, running sessions skipped, temperatures cleared after a time change, and forecast failure.
- **In the running app:** turn the AC on and off, set a planned off time, handle a forgotten session, add a reading with no sessions, and view the estimate card at each level.

The existing OCR tests must pass unchanged.

## Known limits

- Some converted times may have been silently copied from the previous reading. The app can't detect this, so the user should check them.
- A forgotten nap makes the night look more expensive. Listing the sessions on the confirm screen is the only safeguard.
- The app assumes the phone is in the dorm's timezone, as it does now.
