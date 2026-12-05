import { useRef, useState } from 'react';
import { saveSettings } from '../../data/db';
import type { Crop, Reading, Settings } from '../../domain/types';
import { loadPhoto, makeGrayAt } from '../../ocr/canvas';
import { readMeterRobust } from '../../ocr/robust';
import type { ReadResult } from '../../ocr/vote';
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
    setStep('confirm');
  };

  if (step === 'capture') {
    return (
      <div className="stack">
        <h1>New reading</h1>
        <p className="muted">Photograph the submeter straight on, close enough that the kWh number fills a good part of the frame.</p>
        <label className="btn primary block">
          Take photo
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const el = e.currentTarget; void onFile(el.files?.[0]).finally(() => { el.value = ""; }); }} />
        </label>
        <label className="btn block">
          Choose from gallery
          <input type="file" accept="image/*" hidden onChange={(e) => { const el = e.currentTarget; void onFile(el.files?.[0]).finally(() => { el.value = ""; }); }} />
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
