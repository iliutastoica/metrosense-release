import dataset from './metro-schedule-data.js';
const weekdays = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+[12]$/, '').replace(/[^a-z0-9]/g, '');
function serviceDays(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Bucharest', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'}).formatToParts(now).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  const date = new Date(Date.UTC(+parts.year, +parts.month-1, +parts.day));
  const seconds = +parts.hour * 3600 + +parts.minute * 60 + +parts.second;
  return [0, -1].map(offset => { const day = new Date(date.getTime() + offset * 86400000); return {date: day.toISOString().slice(0,10).replaceAll('-',''), weekday: weekdays[day.getUTCDay()], seconds: seconds - offset * 86400}; });
}
// Reject corrupt timing sequences before presenting a schedule-based estimate.
// These conservative limits are quality filters, not official journey times.
export function isUsableTrip(trip) {
  const maxDuration = {M1: 7200, M2: 4500, M3: 5400, M4: 2700, M5: 4500}[trip.line];
  if (!maxDuration || trip.points.length < 2) return false;
  const first = trip.points[0][0], last = trip.points.at(-1)[0];
  return last > first && last - first <= maxDuration && trip.points.every((point, index) => !index || point[0] >= trip.points[index - 1][0]);
}
export function metroSchedule(now = new Date(), station) {
  const days = serviceDays(now);
  const inRange = days.some(day => Object.values(dataset.calendar).some(service => service.start_date <= day.date && day.date <= service.end_date));
  const trains = [], departures = [];
  for (const day of days) for (const trip of dataset.trips) {
    if (!isUsableTrip(trip)) continue;
    const service = dataset.calendar[trip.service];
    if (!service || service[day.weekday] !== '1' || day.date < service.start_date || day.date > service.end_date) continue;
    if (station && station.lines.includes(trip.line)) for (const point of trip.points) {
      if (normalize(point[1]) !== normalize(station.name)) continue;
      const wait = point[0] - day.seconds;
      if (wait >= 0 && wait <= 3600) departures.push({line:trip.line, destination:trip.destination, platform:point[2] || null, estimated:point[5], waitSeconds:wait});
    }
    for (let i=1;i<trip.points.length;i++) {
      const a=trip.points[i-1], b=trip.points[i];
      if (a[0] <= day.seconds && day.seconds < b[0] && b[0] > a[0]) {
        const fraction=(day.seconds-a[0])/(b[0]-a[0]);
        trains.push({line:trip.line,destination:trip.destination,coordinates:[a[3]+(b[3]-a[3])*fraction,a[4]+(b[4]-a[4])*fraction]}); break;
      }
    }
  }
  departures.sort((a,b)=>a.waitSeconds-b.waitSeconds);
  return {valid:inRange, source:dataset.source, snapshot:dataset.snapshot, trains:trains.slice(0,200), departures:departures.slice(0,12)};
}
