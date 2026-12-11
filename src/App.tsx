import { useEffect, useMemo, useState } from 'react';
import { useReadings, useSessions, useSettings } from './data/hooks';
import { fillMissingTemps } from './data/weatherSync';
import { needsBackupReminder } from './data/backup';
import { buildObservations } from './domain/observations';
import { buildPeriods } from './domain/periods';
import type { Reading } from './domain/types';
import { useNow } from './ui/useNow';
import { TabBar, type Tab } from './ui/TabBar';
import { CalendarView } from './ui/CalendarView';
import { FindingsView } from './ui/FindingsView';
import { SettingsView } from './ui/SettingsView';
import { AddReading } from './ui/add/AddReading';

export default function App() {
  const readings = useReadings();
  const sessions = useSessions();
  const settings = useSettings();
  const [tab, setTab] = useState<Tab>('calendar');
  const [editing, setEditing] = useState<Reading | null>(null);
  const [addDate, setAddDate] = useState<string | null>(null);
  const periods = useMemo(() => buildPeriods(readings ?? []), [readings]);
  const { observations, excluded } = useMemo(() => buildObservations(periods, sessions ?? []), [periods, sessions]);

  const now = useNow();
  const missingTemps =
    (readings?.filter((r) => r.outdoorAvg === null).length ?? 0) +
    (sessions?.filter((s) => s.outdoorAvg === null && s.endAt !== null && Date.parse(s.endAt) <= now).length ?? 0);
  const lat = settings?.location?.lat;
  const lon = settings?.location?.lon;
  useEffect(() => {
    void fillMissingTemps();
    const onOnline = () => void fillMissingTemps();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [missingTemps, lat, lon]);

  if (!readings || !sessions || !settings) {
    return <div className="app"><p className="muted">Loading…</p></div>;
  }

  const go = (t: Tab) => {
    setEditing(null);
    setAddDate(null);
    setTab(t);
  };
  const startEdit = (r: Reading) => {
    setEditing(r);
    setAddDate(null);
    setTab('add');
  };
  const startAdd = (date: string) => {
    setEditing(null);
    setAddDate(date);
    setTab('add');
  };

  return (
    <div className="app">
      {needsBackupReminder(readings.length, settings.lastBackupAt) && tab !== 'settings' && (
        <div className="banner" role="status">
          <span>Your data lives only on this phone. Export a backup now and then.</span>
          <button className="btn" onClick={() => go('settings')}>Back up</button>
        </div>
      )}
      {tab === 'calendar' && (
        <CalendarView
          readings={readings}
          periods={periods}
          sessions={sessions}
          observations={observations}
          settings={settings}
          now={now}
          onEdit={startEdit}
          onAdd={startAdd}
        />
      )}
      {tab === 'add' && (
        <AddReading key={editing?.id ?? addDate ?? 'new'} readings={readings} sessions={sessions} settings={settings} editing={editing} initialDate={addDate} onDone={() => go('calendar')} />
      )}
      {tab === 'findings' && <FindingsView periods={periods} observations={observations} excluded={excluded} sessions={sessions} settings={settings} now={now} />}
      {tab === 'settings' && <SettingsView readings={readings} sessions={sessions} settings={settings} />}
      <TabBar tab={tab} onChange={go} />
    </div>
  );
}
