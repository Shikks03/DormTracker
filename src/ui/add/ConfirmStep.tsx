import { useMemo, useState } from 'react';
import { clearTempsAfter, newId, saveReadingWithSessions } from '../../data/db';
import { atTime, formatShort, fromLocalInputOr, toLocalInput } from '../../domain/dates';
import { previousReading } from '../../domain/periods';
import { lastSetpoint, missingNights, overlapHours, sameAsLastNight, sessionProblem, sessionsBetween } from '../../domain/sessions';
import type { AcSession, Reading, Settings } from '../../domain/types';
import { thumbnail } from '../../ocr/canvas';
import { checkPlausibility, parseMeterText } from '../../ocr/parse';
import type { ReadResult } from '../../ocr/vote';
import { SessionEditor } from '../SessionEditor';
import { SessionRow } from '../SessionRow';
import { useAction } from '../useAction';

interface Props {
  readings: Reading[];
  sessions: AcSession[];
  settings: Settings;
  editing: Reading | null;
  ocr: ReadResult | null;
  photo: HTMLCanvasElement | null;
  cropPreview?: string;
  takenAt: string;
  onDone: () => void;
  onRetake?: () => void;
}

export function ConfirmStep({ readings, sessions, editing, ocr, photo, cropPreview, takenAt, onDone, onRetake }: Props) {
  // The previous reading is needed up front to pick the decimal position (X.XXX vs XX.XX).
  const initialPrevKWh = useMemo(() => previousReading(readings, takenAt, editing?.id)?.kWh ?? null, [readings, takenAt, editing]);
  const parsed = useMemo(() => parseMeterText(ocr?.value ?? null, initialPrevKWh), [ocr, initialPrevKWh]);

  const [kwh, setKwh] = useState(editing ? String(editing.kWh) : parsed.kWh !== null ? String(parsed.kWh) : '');
  const initialTakenAt = editing?.takenAt ?? takenAt;
  const [when, setWhen] = useState(toLocalInput(initialTakenAt));
  const [setpoint, setSetpoint] = useState(editing?.acSetpoint?.toString() ?? '');
  // AC times are edited as a draft and stored together with the reading.
  const [original] = useState(sessions);
  const [draft, setDraft] = useState(sessions);
  const [editor, setEditor] = useState<{ session: AcSession; isNew: boolean } | null>(null);
  const [sessionError, setSessionError] = useState('');
  const [note, setNote] = useState(editing?.note ?? '');
  const [isReset, setIsReset] = useState(editing?.isReset ?? false);
  const { busy: saving, failed, run } = useAction();
  const [id] = useState(() => editing?.id ?? newId()); // the same on a second try, so it can't store two readings

  const value = Number(kwh.replace(',', '.'));
  const valid = kwh.trim() !== '' && Number.isFinite(value) && value >= 0;
  // Keeping the seconds matters: an AC session that ended just before the photo belongs to this period only.
  const takenAtISO = when ? fromLocalInputOr(when, initialTakenAt) : initialTakenAt;
  const prev = previousReading(readings, takenAtISO, editing?.id);
  const flags = valid ? checkPlausibility(value, prev, takenAtISO) : [];
  const lower = flags.includes('lower-than-previous');

  const from = prev ? Date.parse(prev.takenAt) : null;
  const to = Date.parse(takenAtISO);
  const inPeriod = from === null ? [] : sessionsBetween(draft, from, to);
  const missing = prev ? missingNights(prev.takenAt, takenAtISO, draft) : [];
  const night = missing[missing.length - 1];
  const copy = night ? sameAsLastNight(draft, night, to, 'copy') : null;

  const putDraft = (s: AcSession) => {
    setDraft((d) => [...d.filter((x) => x.id !== s.id), s]);
    setSessionError('');
    setEditor(null);
  };
  const addCopy = () => {
    if (!copy) return;
    const s = { ...copy, id: newId() };
    const problem = sessionProblem(s, draft, Date.now());
    if (problem) setSessionError(problem);
    else putDraft(s);
  };
  const addBlank = () => {
    const start = night ? atTime(night, 22) : to;
    const s: AcSession = {
      id: newId(),
      startAt: new Date(Math.min(start, to)).toISOString(),
      endAt: null,
      setpoint: lastSetpoint(draft, readings),
      outdoorAvg: null,
    };
    setEditor({ session: s, isNew: true });
  };

  const ocrNotes: string[] = [];
  if (!editing && ocr) {
    if (!ocr.value) ocrNotes.push("Couldn't read the display. Type the number.");
    else if (ocr.uncertain) ocrNotes.push('Low-confidence read. Please double-check the digits.');
    if (parsed.decimalInserted) ocrNotes.push('The decimal point was added automatically.');
  }

  const save = async () => {
    if (!valid) return;
    const timeChanged = !editing || editing.takenAt !== takenAtISO;
    const r: Reading = {
      id,
      takenAt: takenAtISO,
      kWh: value,
      // Only what is on screen: with AC times listed, the field is hidden and what was stored stays.
      acSetpoint: inPeriod.length > 0 ? (editing?.acSetpoint ?? null) : setpoint.trim() === '' ? null : Number(setpoint.replace(',', '.')),
      acFrom: editing?.acFrom,
      acUntil: editing?.acUntil,
      outdoorAvg: timeChanged ? null : (editing?.outdoorAvg ?? null),
      outdoorMax: timeChanged ? null : (editing?.outdoorMax ?? null),
      photoThumb: photo ? await thumbnail(photo) : (editing?.photoThumb ?? null),
      note: note.trim(),
      isReset,
    };
    const changed = draft.filter((s) => !original.includes(s));
    const removed = original.filter((s) => !draft.some((d) => d.id === s.id)).map((s) => s.id);
    await saveReadingWithSessions(r, changed, removed);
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
      {prev && (
        <div className="card">
          <h2>AC times since the last reading</h2>
          {inPeriod.map((s) => (
            <SessionRow key={s.id} session={s} onEdit={() => setEditor({ session: s, isNew: false })} />
          ))}
          {night && <p className="flag">When did the AC run {missing.length > 1 ? `(${missing.length} nights missing, latest ${formatShort(night)})` : `on ${formatShort(night)}`}?</p>}
          {!night && inPeriod.length > 0 && (
            <p className="muted">AC ran <b className="num">{inPeriod.reduce((a, s) => a + overlapHours(s, from as number, to), 0).toFixed(1)} h</b> since the last reading.</p>
          )}
          {sessionError && <p className="flag" role="alert">{sessionError}</p>}
          <div className="row">
            {copy && <button className="btn grow" onClick={addCopy}>Same as last night</button>}
            <button className="btn grow" onClick={addBlank}>Add AC time</button>
          </div>
        </div>
      )}
      {prev && inPeriod.length === 0 && (
        <label className="field">
          <span>AC setting if you don't know the times (°C)</span>
          <input type="number" inputMode="decimal" step="0.5" min="10" max="35" value={setpoint} onChange={(e) => setSetpoint(e.target.value)} placeholder="e.g. 23" />
        </label>
      )}
      <label className="field">
        <span>Note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. fan mode, window open" />
      </label>
      <label className="check">
        <input type="checkbox" checked={isReset} onChange={(e) => setIsReset(e.target.checked)} />
        <span>Meter was reset before this reading</span>
      </label>
      {failed && <p className="flag" role="alert">That didn't work. Try again.</p>}
      <div className="row">
        {onRetake && <button className="btn grow" onClick={onRetake}>Retake</button>}
        {editing && <button className="btn grow" onClick={onDone}>Cancel</button>}
        <button className="btn primary grow" disabled={!valid || saving} onClick={() => void run(save)}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      {editor && (
        <SessionEditor
          session={editor.session}
          isNew={editor.isNew}
          others={draft}
          onSave={putDraft}
          onDelete={editor.isNew ? undefined : () => { setDraft((d) => d.filter((x) => x.id !== editor.session.id)); setEditor(null); }}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}
