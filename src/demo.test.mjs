import { describe, expect, it } from 'vitest';
import { alertsForLines, findStations } from './demo-fixtures.js';

describe('MetroSense synthetic demo', () => {
  it('finds station names without case or surrounding space', () => {
    expect(findStations('  CIVIC ')).toEqual([
      expect.objectContaining({ name: 'Civic Square', lines: ['M1', 'M2'] }),
    ]);
  });

  it('handles a missing match and a cleared search', () => {
    expect(findStations('<script>')).toEqual([]);
    expect(findStations('')).toHaveLength(5);
  });

  it('filters sample alerts across interchange lines and empty lines', () => {
    expect(alertsForLines(['M1', 'M2']).map(({ line }) => line)).toEqual(['M1']);
    expect(alertsForLines(['M2'])).toEqual([]);
    expect(alertsForLines([])).toHaveLength(2);
  });
});
