export const stations = [
  { id: 'civic-square', name: 'Civic Square', lines: ['M1', 'M2'], access: 'Step-free entrance in the sample station' },
  { id: 'north-park', name: 'North Park', lines: ['M1'], access: 'Step-free entrance in the sample station' },
  { id: 'river-market', name: 'River Market', lines: ['M2'], access: 'Step-free access information unavailable' },
  { id: 'university-gate', name: 'University Gate', lines: ['M2', 'M3'], access: 'Step-free entrance in the sample station' },
  { id: 'east-depot', name: 'East Depot', lines: ['M3'], access: 'Step-free access information unavailable' },
];

export const alerts = [
  {
    line: 'M1',
    state: 'Delay',
    title: 'Longer waits on the Central line',
    detail: 'Trains run at longer intervals between North Park and Civic Square in this scenario.',
  },
  {
    line: 'M3',
    state: 'Planned work',
    title: 'Use the east entrance at East Depot',
    detail: 'The west entrance is closed in this scenario. Trains continue serving the station.',
  },
];

export function findStations(query) {
  const keyword = query.trim().toLowerCase();
  return stations.filter(({ name }) => name.toLowerCase().includes(keyword));
}

export function alertsForLines(lines) {
  return lines.length ? alerts.filter(({ line }) => lines.includes(line)) : alerts;
}
