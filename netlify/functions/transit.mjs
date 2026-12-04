import { alertsForLines, findStations, stations } from '../../src/demo-fixtures.js';
import bucharest from '../../src/bucharest-data.js';
import { metroSchedule } from '../../src/metro-schedule.js';
const bucharestStations = bucharest.stations.map((station) => ({
  ...station,
  id: station.name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  access: 'Accessibility information is not verified',
}));

const lines = new Set(stations.flatMap((station) => station.lines));
const allowedOrigins = new Set([
  'https://metrosense-bucharest-iliuta.netlify.app',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
]);

function corsHeaders(origin) {
  if (!allowedOrigins.has(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function json(request, status, body, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request.headers.get('origin')),
      ...headers,
    },
  });
}

function ok(request, data) {
  return json(request, 200, { source: 'synthetic', data });
}

function invalidQuery(request) {
  return json(request, 400, { error: 'Invalid query parameters.' });
}

function hasOnly(params, key) {
  return Array.from(params.keys()).every((name) => name === key) && params.getAll(key).length <= 1;
}

export default function transit(request) {
  const origin = request.headers.get('origin');
  if (origin && !allowedOrigins.has(origin)) {
    return json(request, 403, { error: 'Browser origin not allowed.' });
  }

  if (request.method === 'OPTIONS') {
    if (!origin) return json(request, 403, { error: 'Origin required for preflight.' });
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (request.method !== 'GET') {
    return json(request, 405, { error: 'Use GET.' }, { Allow: 'GET, OPTIONS' });
  }

  const { pathname, searchParams } = new URL(request.url);
  if (pathname === '/api/v2/schedule') {
    if (!hasOnly(searchParams, 'station')) return invalidQuery(request);
    const id = searchParams.get('station');
    const station = id ? bucharestStations.find(item => item.id === id) : undefined;
    if (id && !station) return json(request, 404, {error:'Station not found.'});
    return json(request, 200, {source:'tpbi-schedule', data:metroSchedule(new Date(), station)});
  }
  if (pathname === '/api/v2/map') {
    if (searchParams.size) return invalidQuery(request);
    return json(request, 200, { source: 'openstreetmap', data: {
      routes: bucharest.routes, roads: bucharest.roads, stations: bucharestStations,
      attribution: bucharest.source, license: bucharest.license, snapshot: bucharest.osmFetchedAt,
    } });
  }
  if (pathname === '/api/v2/stations') {
    const query = searchParams.get('q') ?? '';
    if (!hasOnly(searchParams, 'q') || query.length > 100) return invalidQuery(request);
    const keyword = query.trim().toLocaleLowerCase('ro');
    return json(request, 200, { source: 'openstreetmap', data: bucharestStations.filter(({name}) => name.toLocaleLowerCase('ro').includes(keyword)) });
  }
  const bucharestId = /^\/api\/v2\/stations\/([a-z0-9-]{1,60})$/.exec(pathname)?.[1];
  if (bucharestId) {
    if (searchParams.size) return invalidQuery(request);
    const station = bucharestStations.find(({id}) => id === bucharestId);
    if (station) return json(request, 200, {source: 'openstreetmap', data: {...station, alerts: []}});
    return json(request, 404, {error: 'Station not found.'});
  }
  if (pathname === '/api/v1/stations') {
    const query = searchParams.get('q') ?? '';
    if (!hasOnly(searchParams, 'q') || query.length > 100) return invalidQuery(request);
    return ok(request, findStations(query));
  }

  if (pathname === '/api/v1/alerts') {
    const line = searchParams.get('line') ?? '';
    if (!hasOnly(searchParams, 'line') || (line && !lines.has(line))) return invalidQuery(request);
    return ok(request, alertsForLines(line ? [line] : []));
  }

  const id = /^\/api\/v1\/stations\/([a-z0-9-]{1,60})$/.exec(pathname)?.[1];
  if (id) {
    if (searchParams.size) return invalidQuery(request);
    const station = stations.find((entry) => entry.id === id);
    if (station) return ok(request, { ...station, alerts: alertsForLines(station.lines) });
  }

  return json(request, 404, { error: 'Route or station not found.' });
}

export const config = {
  path: ['/api/v1/*', '/api/v2/*'],
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
