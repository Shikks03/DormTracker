import { useMemo, useState } from 'react';
import { clearTempsAfter, newId, saveReading } from '../../data/db';
import { fromLocalInput, toLocalInput } from '../../domain/dates';
import { acHours } from '../../domain/acHours';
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
  cropPreview?: string;
  takenAt: string;
  onDone: () => void;
  onRetake?: () => void;
}

export function ConfirmStep({ readings, editing, ocr, photo, cropPreview, takenAt, onDone, onRetake }: Props) {
  // The previous reading is needed up front to pick the decimal position (X.XXX vs XX.XX).
  const initialPrevKWh = useMemo(() => previousReading(readings, takenAt, editing?.id)?.kWh ?? null, [readings, takenAt, editing]);
  const parsed = useMemo(() => parseMeterText(ocr?.value ?? null, initialPrevKWh), [ocr, initialPrevKWh]);
  const lastSetpoint = useMemo(() => [...readings].reverse().find((r) => r.acSetpoint !== null)?.acSetpoint ?? null, [readings]);

  const [kwh, setKwh] = useState(editing ? String(editing.kWh) : parsed.kWh !== null ? String(parsed.kWh) : '');
  const [when, setWhen] = useState(toLocalInput(editing?.takenAt ?? takenAt));
  const [setpoint, setSetpoint] = useState(editing ? (editing.acSetpoint?.toString() ?? '') : (lastSetpoint?.toString() ?? ''));
  const lastTimes = useMemo(() => [...readings].reverse().find((r) => r.acFrom && r.acUntil), [readings]);
  const [acFrom, setAcFrom] = useState(editing ? (editing.acFrom ?? '') : (lastTimes?.acFrom ?? ''));
  const [acUntil, setAcUntil] = useState(editing ? (editing.acUntil ?? '') : (lastTimes?.acUntil ?? ''));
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
      acFrom: acFrom && acUntil ? acFrom : null,
      acUntil: acFrom && acUntil ? acUntil : null,
      outdoorAvg: timeChanged ? null : (editing?.outdoorAvg ?? null),
      outdoorMax: timeChanged ? null : (editing?.outdoorMax ?? null),
      photoThumb: photo ? await thumbnail(photo) : (editing?.photoThumb ?? null),
      note: note.trim(),
      isReset,
    };
    await saveReading(r);
    if (timeChanged) {
      await clearTempsAfter(takenAtISO, r.id); // new neighbour (covers backdated inserts)
      if (editing) await clearTempsAfter(editing.takenAt, r.id); // old neighbour when the time moved
    }
    onDone();
  };

  return (
    <div className="stack">
      <h1>{editing ? 'Edit reading' : 'Confirm reading'}</h1>
      {!editing && cropPreview && <img className="crop-preview" src={cropPreview} alt="Framed meter display" />}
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
                  const v = parseMeterText(c.text, prev?.kWh ?? null).kWh;
                  if (v !== null) setKwh(String(v));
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
      <div className="row">
        <label className="field grow">
          <span>AC on from</span>
          <input type="time" value={acFrom} onChange={(e) => setAcFrom(e.target.value)} />
        </label>
        <label className="field grow">
          <span>until</span>
          <input type="time" value={acUntil} onChange={(e) => setAcUntil(e.target.value)} />
        </label>
      </div>
      {acHours(acFrom, acUntil) !== null && <p className="muted">AC ran <b className="num">{acHours(acFrom, acUntil)!.toFixed(2)} h</b> a night</p>}
      {(acFrom === '') !== (acUntil === '') && <p className="muted">Fill in both times to record the hours.</p>}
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
