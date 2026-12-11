import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings, listReadings, listSessions } from './db';
import type { AcSession, Reading, Settings } from '../domain/types';

export function useReadings(): Reading[] | undefined {
  return useLiveQuery(() => listReadings(), []);
}

export function useSessions(): AcSession[] | undefined {
  return useLiveQuery(() => listSessions(), []);
}

export function useSettings(): Settings | undefined {
  return useLiveQuery(() => getSettings(), []);
}
