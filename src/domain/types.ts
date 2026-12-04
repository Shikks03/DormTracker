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
