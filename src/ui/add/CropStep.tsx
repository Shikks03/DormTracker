import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Crop } from '../../domain/types';
import { normalizeAngle, rotateQuarter, splitAngle } from '../../ocr/angle';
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
  const { quarter, tilt } = splitAngle(angle);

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
      <p className="muted">Turn the photo with the 90° buttons, use the slider to level the display, then fit the box around the big number with a little margin on every side. This framing is remembered for next time.</p>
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
      <div className="field">
        <span id="rot-label" className="muted">Rotation {quarter}° · Tilt {tilt.toFixed(1)}°</span>
        <div className="row">
          <button type="button" className="btn" aria-label="Rotate 90 degrees anticlockwise" onClick={() => onChange(rotateQuarter(angle, -1), crop)}>⟲ 90°</button>
          <input className="grow" type="range" aria-labelledby="rot-label" min={-45} max={45} step={0.5} value={tilt} onChange={(e) => onChange(normalizeAngle(quarter + Number(e.target.value)), crop)} />
          <button type="button" className="btn" aria-label="Rotate 90 degrees clockwise" onClick={() => onChange(rotateQuarter(angle, 1), crop)}>⟳ 90°</button>
        </div>
      </div>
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
