import { describe, expect, it } from 'vitest';
import { metroSchedule, isUsableTrip } from './metro-schedule.js';
describe('TPBI scheduled service snapshot', () => {
  it('finds scheduled trains and station departures on an active service day', () => {
    const result = metroSchedule(new Date('2026-12-04T10:00:00Z'), {name:'Obor', lines:['M1']});
    expect(result.valid).toBe(true);
    expect(result.trains.length).toBeGreaterThan(0);
    expect(result.departures.length).toBeGreaterThan(0);
    expect(result.departures.every(item => item.line === 'M1' && item.waitSeconds >= 0)).toBe(true);
  });
  it('rejects implausible and reversed trip timing before estimating trains', () => {
    expect(isUsableTrip({line:'M4', points:[[0],[4000]]})).toBe(false);
    expect(isUsableTrip({line:'M4', points:[[100],[90]]})).toBe(false);
    expect(isUsableTrip({line:'M4', points:[[0],[1200]]})).toBe(true);
  });
  it('does not present expired data as current' , () => {
    expect(metroSchedule(new Date('2028-01-10T10:00:00Z')).valid).toBe(false);
    expect(metroSchedule(new Date('2028-01-10T10:00:00Z')).trains).toEqual([]);
  });
});
