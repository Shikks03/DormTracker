import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings, listReadings } from './db';
import type { Reading, Settings } from '../domain/types';

export function useReadings(): Reading[] | undefined {
  return useLiveQuery(() => listReadings(), []);
}

export function useSettings(): Settings | undefined {
  return useLiveQuery(() => getSettings(), []);
}
