import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alertsForLines, findStations } from './demo-fixtures.js';

describe('MetroSense synthetic demo', () => {
  it('pins the deployed script to its actual bytes in HTML and the Netlify CSP', () => {
    const script = readFileSync(new URL('../demo/app.js', import.meta.url));
    const html = readFileSync(new URL('../demo/index.html', import.meta.url), 'utf8');
    const config = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8');
    const integrity = `sha384-${createHash('sha384').update(script).digest('base64')}`;

    expect(html).toContain(`src="./app.js" integrity="${integrity}"`);
    expect(config).toContain(`script-src '${integrity}' `);
  });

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
