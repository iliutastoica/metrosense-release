import { alertsForLines, findStations, stations } from '../../src/demo-fixtures.js';

const lines = new Set(stations.flatMap((station) => station.lines));

function json(status, body, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

function ok(data) {
  return json(200, { source: 'synthetic', data });
}

function invalidQuery() {
  return json(400, { error: 'Invalid query parameters.' });
}

function hasOnly(params, key) {
  return Array.from(params.keys()).every((name) => name === key) && params.getAll(key).length <= 1;
}

export default function transit(request) {
  if (request.method !== 'GET') {
    return json(405, { error: 'Use GET.' }, { Allow: 'GET' });
  }

  const { pathname, searchParams } = new URL(request.url);
  if (pathname === '/api/v1/stations') {
    const query = searchParams.get('q') ?? '';
    if (!hasOnly(searchParams, 'q') || query.length > 100) return invalidQuery();
    return ok(findStations(query));
  }

  if (pathname === '/api/v1/alerts') {
    const line = searchParams.get('line') ?? '';
    if (!hasOnly(searchParams, 'line') || (line && !lines.has(line))) return invalidQuery();
    return ok(alertsForLines(line ? [line] : []));
  }

  const id = /^\/api\/v1\/stations\/([a-z0-9-]{1,60})$/.exec(pathname)?.[1];
  if (id) {
    if (searchParams.size) return invalidQuery();
    const station = stations.find((entry) => entry.id === id);
    if (station) return ok({ ...station, alerts: alertsForLines(station.lines) });
  }

  return json(404, { error: 'Route or station not found.' });
}

export const config = {
  path: '/api/v1/*',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
