# Calendar: add from a day, and night ribbons

Date: 2026-12-05. Builds on `2026-12-03-dorm-ac-tracker-design.md`.

## Goals

1. Add a reading from the calendar by tapping a day, instead of only through the Add tab.
2. Show on the calendar that a measurement covers "the night of Day A until the morning of Day B".

## Decisions (from brainstorming)

- Visualisation: **thickness ribbon**. A dusk-to-dawn gradient bar runs from the evening half of the first night's cell to the morning half of the cell where the closing reading was taken. Its height scales with kWh per night.
- Add flow: the day sheet gets a **+ Add reading** button that opens the existing add flow with the tapped date pre-filled.
- Not built: the night timeline in the day sheet (mockup C), the chip, two-tone cell and heat-ribbon variants.

## Ribbons

New pure module `src/domain/ribbons.ts`:

```ts
interface RibbonSegment {
  id: string;          // period id (closing reading id)
  row: number;         // week row in the month grid, 0-based
  x0: number; x1: number; // horizontal extent within the row, in cell units (0..7)
  capStart: boolean;   // true: this piece starts at the real evening (shows moon)
  capEnd: boolean;     // true: this piece ends at the real morning (shows sun)
  t: number;           // 0..1 height scale from kWh per night, normalised over visible periods
  nights: number;
  kWh: number;         // period total
  perNight: number;
  endDate: string;     // date key of the closing reading, opened on tap
}
ribbonSegments(periods: Period[], month: string): RibbonSegment[]
```

- Grid index `u = lead + dayOffset`, where `lead = (firstOfMonth.getDay() + 6) % 7` and `dayOffset` is days since the 1st (negative or past the month end for dates outside it).
- Start `us = idx(p.dates[0]) + 0.6`. End `ue = idx(dateKey(p.end.takenAt)) + 0.4`. If the end cell is not after the start cell (a reading closes within the same date), use `idx + 0.1` to `idx + 0.9`.
- A ribbon crossing week rows is split per row. A piece that continues from a previous row has `capStart = false`; one that continues to the next has `capEnd = false`. Rows outside the month grid are dropped.
- `t = (perNight - lo) / (hi - lo)` over periods that overlap the month, `0.5` when `hi == lo`.

`CalendarView` renders the cells with explicit `gridRow/gridColumn` and each segment as an overlay grid item aligned to the bottom of its row. A segment is a button (opens the day sheet for `endDate`), height `12 + t * 12` px. Multi-night ribbons get a dashed outline and, when at least two cells wide, an "N nights" label. Cells lose the heat tint; they keep the day number, kWh per night, AC setpoint and the `today` outline and reading dot. Bottom padding of cells is reserved for the ribbon. The `heat` CSS variables and the dashed `span` cell style are removed.

## Add from the calendar

- `DaySheet` takes `onAdd: () => void` and shows **+ Add reading** at the top, also on days without usage.
- `CalendarView` takes `onAdd(date)`; `App` stores `addDate` and switches to the Add tab. Opening Add from the tab bar or editing clears it.
- `AddReading` takes optional `initialDate` (date key). The reading time starts at **07:30 local** on that date (`morningOf(key)` in `dates.ts`), because a morning reading closes the previous night. The confirm screen still allows changing date and time.
- When `initialDate` is set, a chosen photo no longer overwrites the time with the file's modified timestamp.

## Testing

Unit tests: `ribbonSegments` (single night, multi-night, same-day close, row wrap, month clipping, height scaling) and `morningOf`. The drawing is checked by running the app, not unit-tested.

## Addendum: AC on/off times

Readings get optional `acFrom` / `acUntil` (HH:MM, nightly clock times). The confirm screen has two time inputs (defaulting to the last reading's values), saved only when both are set. `acHours(from, until)` handles crossing midnight (equal times = 24 h). The day sheet shows "AC on 22:30 → 06:45 · 8.25 h" and **kWh / AC hour** (`perNight / hours`). The ribbon and findings are unchanged. Older readings and backups without the fields still load.
