import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import transit from '../netlify/functions/transit.mjs';

const port = Number(process.env.PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/vendor/maplibre-gl.js', ['vendor/maplibre-gl.js', 'text/javascript']],
  ['/vendor/maplibre-gl.css', ['vendor/maplibre-gl.css', 'text/css']],
]);

createServer(async (req, res) => {
  const url = new URL(req.url, origin);
  if (url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/api/v2/')) {
    const response = transit(new Request(url, { method: req.method }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
    return;
  }
  const asset = files.get(url.pathname);
  if (!asset) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    let payload = await readFile(new URL(`../demo/${asset[0]}`, import.meta.url));
    if (asset[0] === 'index.html') {
      payload = Buffer.from(payload.toString().replaceAll('https://metrosense-bff-iliuta.netlify.app', origin));
    }
    res.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8` });
    res.end(payload);
  } catch {
    res.writeHead(500);
    res.end();
  }
}).listen(port, '127.0.0.1', () => console.log(`MetroSense demo available at ${origin}/`));
