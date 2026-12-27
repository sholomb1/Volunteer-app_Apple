/**
 * Dec 24 speed: the small bits of the Coverage map that the office portal's map (CoordinatorPortal → CoordMap)
 * needs. They used to come from coverage-panel.tsx, so the Live Board downloaded the whole Coverage panel on
 * open; now the panel's code downloads only when the Coverage map opens (it lives with the other tab panels).
 * coverage-panel.tsx re-exports these, so both sides use the same query, colors and events.
 */
import { useQuery } from '@tanstack/react-query';
import { adminCRUD, type CoverageResponse } from './api';
import { whenText } from './display';

/** One query for the panel + the map. */
export const COVERAGE_KEY = ['coverage'] as const;
export function useCoverage() {
  return useQuery<CoverageResponse>({ queryKey: COVERAGE_KEY, queryFn: adminCRUD.coverage, refetchInterval: 120_000, staleTime: 60_000 });
}

/** Map + panel colors (same on both). */
export const COVER_HEX: Record<'red' | 'orange' | 'green' | 'none', string> = {
  red: '#C8553D', orange: '#E0972A', green: '#2F7D4A', none: '#8A8F98',
};
export const COVER_WORD: Record<'red' | 'orange' | 'green', string> = {
  red: 'No drivers', orange: '1–2 drivers', green: '3+ drivers',
};

/** Panel ↔ map: tapping an area on one side opens / shows it on the other. */
export const COVERAGE_FOCUS_EVENT = 'zlz-coverage-focus'; // panel → map: { id }
export const COVERAGE_OPEN_EVENT = 'zlz-coverage-open';   // map → panel: { id }
export function emitCoverage(name: string, id: number) {
  try { window.dispatchEvent(new CustomEvent(name, { detail: { id } })); } catch { /* old browser */ }
}

/** "2026-11-04 12:00" → "Wed Nov 4 · 12:00 PM" / "tomorrow 9:00 AM". */
export function nextPickupText(s: string | null | undefined): string {
  if (!s) return '';
  const [ymd, hm] = String(s).split(' ');
  return whenText(ymd, hm);
}
