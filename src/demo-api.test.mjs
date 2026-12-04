import { describe, expect, it } from 'vitest';
import transit, { config } from '../netlify/functions/transit.mjs';

const api = (path, method, headers) => transit(new Request(`https://metrosense.example/api/v1/${path}`, { method, headers }));

describe('MetroSense shared synthetic API', () => {
  it('serves Bucharest geography and station lookup to originless clients', async () => {
    const map = transit(new Request('https://metrosense.example/api/v2/map'));
    const mapBody = await map.json();
    expect(mapBody.source).toBe('openstreetmap');
    expect(mapBody.data.routes.features.length).toBeGreaterThan(1);
    const stations = transit(new Request('https://metrosense.example/api/v2/stations?q=Obor'));
    expect(await stations.json()).toMatchObject({source: 'openstreetmap', data: [{name: 'Obor'}]});
  });
  it('serves the buffered timetable without accepting arbitrary station or query inputs', async () => {
    const response = transit(new Request('https://metrosense.example/api/v2/schedule?station=obor'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({source:'tpbi-schedule', data:{source:'TPBI (Transport Public București-Ilfov)', snapshot:'2026-11-04'}});
    expect(transit(new Request('https://metrosense.example/api/v2/schedule?station=missing')).status).toBe(404);
    expect(transit(new Request('https://metrosense.example/api/v2/schedule?station=obor&station=obor')).status).toBe(400);
    expect(transit(new Request('https://metrosense.example/api/v2/schedule?other=x')).status).toBe(400);
  });
  it('returns a search result to a native HTTP client without an Origin or credentials', async () => {
    const response = api('stations?q=CiViC%20Sq', 'GET', { Accept: 'application/json' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(await response.json()).toMatchObject({
      source: 'synthetic', data: [{ id: 'civic-square', lines: ['M1', 'M2'] }],
    });
  });

  it('allows the web UI origin and answers CORS preflight without enabling credentials', async () => {
    const origin = 'https://metrosense-bucharest-iliuta.netlify.app';
    const response = transit(new Request('https://metrosense-api.example/api/v2/map', {
      headers: { Origin: origin, Accept: 'application/json' },
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(response.headers.has('Access-Control-Allow-Credentials')).toBe(false);

    const preflight = transit(new Request('https://metrosense-api.example/api/v2/map', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    }));
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, OPTIONS');
  });

  it('rejects explicit browser origins outside the UI allowlist', () => {
    const response = transit(new Request('https://metrosense-api.example/api/v2/map', {
      headers: { Origin: 'https://other.example' },
    }));
    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('returns station details with only the associated line alerts', async () => {
    const response = api('stations/civic-square');
    expect(await response.json()).toMatchObject({
      source: 'synthetic', data: { id: 'civic-square', alerts: [{ line: 'M1', state: 'Delay' }] },
    });
    expect(api('stations/unknown').status).toBe(404);
  });

  it('filters alerts and returns an empty list for a line without alerts', async () => {
    expect(await api('alerts?line=M2').json()).toEqual({ source: 'synthetic', data: [] });
    expect(await api('alerts?line=M3').json()).toMatchObject({
      source: 'synthetic', data: [{ line: 'M3', state: 'Planned work' }],
    });
  });

  it('rejects invalid filters, unrecognized query keys and repeated or oversized search terms', () => {
    for (const path of ['alerts?line=M9', 'stations?unexpected=yes', 'stations?q=one&q=two', `stations?q=${'x'.repeat(101)}`, 'stations/civic-square?q=foo']) {
      const response = api(path);
      expect(response.status).toBe(400);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('rejects writes and unknown routes and configures a platform rate limit', () => {
    const response = api('stations', 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, OPTIONS');
    expect(api('unknown').status).toBe(404);
    expect(config).toMatchObject({ path: ['/api/v1/*', '/api/v2/*'], rateLimit: { windowLimit: 120, windowSize: 60 } });
  });
});
