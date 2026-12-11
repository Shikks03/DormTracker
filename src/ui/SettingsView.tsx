import { useEffect, useState } from 'react';
import { mergeAll, replaceAll, saveSettings } from '../data/db';
import { fromBackup, parseBackup, toBackup, type BackupFile } from '../data/backup';
import { geocode } from '../data/weather';
import { dateKey } from '../domain/dates';
import { DEFAULT_SETTINGS, type AcSession, type GeoLocation, type Reading, type Settings } from '../domain/types';

export function SettingsView({ readings, sessions, settings }: { readings: Reading[]; sessions: AcSession[]; settings: Settings }) {
  const [price, setPrice] = useState(settings.pricePerKWh ? String(settings.pricePerKWh) : '');
  const [currency, setCurrency] = useState(settings.currency);
  const [city, setCity] = useState('');
  const [results, setResults] = useState<GeoLocation[]>([]);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [msg, setMsg] = useState('');
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  const savePrice = async () => {
    await saveSettings({
      pricePerKWh: Number(price.replace(',', '.')) || 0,
      currency: currency.trim().toUpperCase() || DEFAULT_SETTINGS.currency,
    });
    setMsg('Price saved.');
  };

  const useGps = () => {
    if (!navigator.geolocation) {
      setMsg('Location is not available on this device. Search for your city instead.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void saveSettings({ location: { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Current location' } });
        setMsg('Location saved.');
      },
      () => setMsg('Location permission denied. Search for your city instead.'),
      { enableHighAccuracy: false, timeout: 15000 },
    );
  };

  const search = async () => {
    setMsg('');
    try {
      const r = await geocode(city.trim());
      setResults(r);
      if (!r.length) setMsg('No matches.');
    } catch {
      setMsg('Search failed. Are you online?');
    }
  };

  const exportData = async () => {
    const file = await toBackup(readings, sessions, settings);
    const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `ac-meter-backup-${dateKey(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    await saveSettings({ lastBackupAt: new Date().toISOString() });
    setMsg('Backup downloaded.');
  };

  const pickImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      setPending(parseBackup(await f.text()));
      setMsg('');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const applyImport = async (mode: 'replace' | 'merge') => {
    if (!pending) return;
    const incoming = fromBackup(pending);
    let skipped = 0;
    if (mode === 'replace') {
      await replaceAll(incoming.readings, incoming.sessions);
      await saveSettings(pending.settings);
    } else {
      skipped = await mergeAll(incoming.readings, incoming.sessions, pending.version === 1);
    }
    const note = skipped ? ` Skipped ${skipped} AC session${skipped === 1 ? '' : 's'} that overlapped yours.` : '';
    setMsg(`Imported ${incoming.readings.length} readings and ${incoming.sessions.length - skipped} AC sessions (${mode}).${note}`);
    setPending(null);
  };

  return (
    <div>
      <h1>Settings</h1>
      {msg && <p className="ok" role="status">{msg}</p>}

      <div className="card stack">
        <h2>Electricity price</h2>
        <div className="row">
          <label className="field grow"><span>Price per kWh</span><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 12.50" /></label>
          <label className="field" style={{ width: 96 }}><span>Currency</span><input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} /></label>
        </div>
        <button className="btn primary block" onClick={() => void savePrice()}>Save price</button>
      </div>

      <div className="card stack">
        <h2>Location (for outdoor temperature)</h2>
        <p className="muted">{settings.location ? `Using: ${settings.location.label}` : 'Not set. Outdoor temperatures will not be fetched.'}</p>
        <button className="btn block" onClick={useGps}>Use my current location</button>
        <div className="row">
          <input className="grow" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Search city" onKeyDown={(e) => e.key === 'Enter' && void search()} />
          <button className="btn" onClick={() => void search()} disabled={!city.trim()}>Search</button>
        </div>
        {results.length > 0 && (
          <ul className="results">
            {results.map((r) => (
              <li key={`${r.lat},${r.lon}`}>
                <button className="btn block" onClick={() => { void saveSettings({ location: r }); setResults([]); setMsg(`Location set to ${r.label}.`); }}>{r.label}</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card stack">
        <h2>Backup</h2>
        <p className="muted">
          Data is stored only in this browser{persisted === true ? ' (protected from automatic cleanup)' : persisted === false ? ' and may be cleared if the phone runs low on space' : ''}.
          {settings.lastBackupAt ? ` Last backup: ${new Date(settings.lastBackupAt).toLocaleDateString()}.` : ' No backup yet.'}
        </p>
        <button className="btn primary block" onClick={() => void exportData()} disabled={!readings.length && !sessions.length}>Export backup</button>
        <label className="btn block">
          Import backup…
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { const el = e.currentTarget; void pickImport(el.files?.[0]).finally(() => { el.value = ""; }); }} />
        </label>
        {pending && (
          <div className="stack">
            <p>Backup from {new Date(pending.exportedAt).toLocaleString()} with {pending.readings.length} readings.</p>
            <div className="row">
              <button className="btn danger grow" onClick={() => void applyImport('replace')}>Replace all</button>
              <button className="btn grow" onClick={() => void applyImport('merge')}>Merge</button>
            </div>
            <button className="btn block" onClick={() => setPending(null)}>Cancel</button>
          </div>
        )}
      </div>

      <div className="card stack">
        <h2>Meter reading</h2>
        <p className="muted">Saved framing: tilt {settings.ocr.angle.toFixed(1)}°. Reset it if the meter moved or readings keep failing.</p>
        <button className="btn block" onClick={() => { void saveSettings({ ocr: DEFAULT_SETTINGS.ocr }); setMsg('Framing reset.'); }}>Reset framing</button>
      </div>
    </div>
  );
}
