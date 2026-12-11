import { useEffect, useRef, useState } from 'react';
import { saveSettings } from '../../data/db';
import { morningOf } from '../../domain/dates';
import type { AcSession, Crop, Reading, Settings } from '../../domain/types';
import { loadPhoto, makeGrayAt, rotateCanvas } from '../../ocr/canvas';
import { readMeterRobust } from '../../ocr/robust';
import type { ReadResult } from '../../ocr/vote';
import { ConfirmStep } from './ConfirmStep';
import { CropStep } from './CropStep';

interface Props {
  readings: Reading[];
  sessions: AcSession[];
  settings: Settings;
  editing: Reading | null;
  initialDate?: string | null; // date key picked on the calendar; the reading starts at 07:30 that day
  onDone: () => void;
}

type Step = 'capture' | 'crop' | 'reading' | 'confirm';

const PREVIEW_MAX_W = 720;

/** Colour (not binarized) image of the framed region, rotated as the user chose, as an object URL. */
async function framedPreview(photo: HTMLCanvasElement, angle: number, crop: Crop): Promise<string | undefined> {
  const r = rotateCanvas(photo, angle);
  const sw = Math.max(1, crop.w * r.width);
  const sh = Math.max(1, crop.h * r.height);
  const scale = Math.min(1, PREVIEW_MAX_W / sw);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  out.getContext('2d')!.drawImage(r, crop.x * r.width, crop.y * r.height, sw, sh, 0, 0, out.width, out.height);
  r.width = r.height = 0;
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/jpeg', 0.9));
  out.width = out.height = 0;
  return blob ? URL.createObjectURL(blob) : undefined;
}

export function AddReading({ readings, sessions, settings, editing, initialDate, onDone }: Props) {
  const [step, setStep] = useState<Step>(editing ? 'confirm' : 'capture');
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [angle, setAngle] = useState(settings.ocr.angle);
  const [crop, setCrop] = useState<Crop>(settings.ocr.crop);
  const [ocr, setOcr] = useState<ReadResult | null>(null);
  const [cropPreview, setCropPreview] = useState<string | undefined>();
  const [error, setError] = useState('');
  const takenAt = useRef(initialDate ? morningOf(initialDate) : new Date().toISOString());

  useEffect(() => () => { if (cropPreview) URL.revokeObjectURL(cropPreview); }, [cropPreview]);

  /** Drops the photo and everything derived from it, then moves to `next`. */
  const resetTo = (next: Step) => {
    if (photo) photo.width = photo.height = 0;
    setPhoto(null);
    setOcr(null);
    setCropPreview(undefined); // the effect above revokes the old object URL
    setStep(next);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      if (!initialDate) takenAt.current = new Date(file.lastModified || Date.now()).toISOString();
      setPhoto(await loadPhoto(file));
      setStep('crop');
    } catch {
      setError('Could not open that image. Try another photo.');
    }
  };

  const runOcr = async () => {
    if (!photo) return;
    setStep('reading');
    try {
      await saveSettings({ ocr: { angle, crop } });
    } catch {
      /* remembering the framing is optional */
    }
    await new Promise((r) => setTimeout(r, 30)); // let "Reading…" paint before the CPU-heavy vote
    const { grayAt, dispose } = makeGrayAt(photo);
    try {
      setOcr(readMeterRobust(grayAt, angle, crop));
    } catch {
      setOcr(null); // manual entry on the confirm screen
    } finally {
      dispose();
    }
    try {
      setCropPreview(await framedPreview(photo, angle, crop));
    } catch {
      setCropPreview(undefined);
    }
    setStep('confirm');
  };

  if (step === 'capture') {
    return (
      <div className="stack">
        <h1>New reading</h1>
        <ul className="tips muted">
          <li>Hold the phone upright, straight in front of the display.</li>
          <li>Get close: the kWh number should fill about a third of the photo's width.</li>
          <li>Light the display evenly and avoid glare (turn on a room light; flash often glares).</li>
        </ul>
        <label className="btn primary block">
          Take photo
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const el = e.currentTarget; void onFile(el.files?.[0]).finally(() => { el.value = ""; }); }} />
        </label>
        <label className="btn block">
          Choose from gallery
          <input type="file" accept="image/*" hidden onChange={(e) => { const el = e.currentTarget; void onFile(el.files?.[0]).finally(() => { el.value = ""; }); }} />
        </label>
        <button className="btn block" onClick={() => resetTo('confirm')}>Enter manually</button>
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
        onBack={() => resetTo('capture')}
      />
    );
  }

  if (step === 'reading') return <p className="muted">Reading the display…</p>;

  return (
    <ConfirmStep
      readings={readings}
      sessions={sessions}
      settings={settings}
      editing={editing}
      ocr={ocr}
      photo={photo}
      cropPreview={cropPreview}
      takenAt={takenAt.current}
      onDone={onDone}
      onRetake={editing ? undefined : () => resetTo('capture')}
    />
  );
}
