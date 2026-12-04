const get = (id) => document.getElementById(id);
const apiBase = document.querySelector('meta[name="metrosense-api-base"]')?.content || location.origin;
const apiUrl = (path) => new URL(path, apiBase).toString();
const query = get('station-query');
const stationList = get('station-list');
const network = get('network-map');
const mapStation = get('map-station');
const alertLine = get('alert-line');
const alertList = get('alert-list');
const retry = get('retry-api');
const controllers = new Map();
const failures = new Set();
let selectedStation;
let queryTimer;

function element(tag, label, className) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (className) node.className = className;
  return node;
}

function itemCount(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function lineBadge(line) {
  const badge = element('span', line, 'line-badge');
  badge.dataset.line = line;
  return badge;
}

function cancel(kind) {
  controllers.get(kind)?.abort();
  controllers.delete(kind);
}

async function load(kind, path, render, showError) {
  cancel(kind);
  const controller = new AbortController();
  controllers.set(kind, controller);

  try {
    const response = await fetch(apiUrl(path), {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('Sample data unavailable');
    const body = await response.json();
    const expectedSource = kind === 'alerts' ? 'synthetic' : kind === 'schedule' ? 'tpbi-schedule' : 'openstreetmap';
    if (body.source !== expectedSource) throw new Error('Unexpected data source');
    if (!controller.signal.aborted) {
      render(body.data);
      failures.delete(kind);
    }
  } catch {
    if (!controller.signal.aborted) {
      showError();
      failures.add(kind);
    }
  } finally {
    if (failures.size === 0 && document.activeElement === retry) query.focus();
    retry.hidden = failures.size === 0;
    if (controllers.get(kind) === controller) controllers.delete(kind);
  }
}

function updateSelection() {
  for (const button of document.querySelectorAll('button[data-station]')) {
    button.setAttribute('aria-pressed', String(button.dataset.station === selectedStation?.id));
  }
  for (const marker of network.querySelectorAll('[data-station]')) {
    marker.classList.toggle('selected', marker.dataset.station === selectedStation?.id);
  }
  mapStation.value = selectedStation?.id ?? '';
}

function showStation(station, fromMap = false) {
  selectedStation = station;
  updateSelection();
  const detail = get('station-detail');
  get('detail-title').textContent = station.name;
  get('detail-summary').textContent = '';
  get('detail-alerts').textContent = 'Loading station details…';
  detail.hidden = false;
  if (fromMap) detail.focus();
  refreshSchedule();
  return load('detail', `/api/v2/stations/${encodeURIComponent(station.id)}`, (data) => {
    get('detail-summary').textContent = `${data.lines.join(' · ')}. ${data.access}.`;
    get('detail-alerts').textContent = 'Live station alerts are not available in this demo.';
  }, () => { get('detail-alerts').textContent = 'Station details could not load.'; });
}

function stationButton(station, fromMap = false) {
  const button = element('button', '');
  button.type = 'button';
  button.dataset.station = station.id;
  button.setAttribute('aria-controls', 'station-detail');
  button.setAttribute('aria-pressed', String(station.id === selectedStation?.id));
  button.append(element('strong', station.name));
  if (!fromMap) {
    const badges = element('span', '', 'badges');
    badges.append(...station.lines.map(lineBadge));
    button.append(badges);
  }
  button.addEventListener('click', () => showStation(station, fromMap));
  return button;
}

// The SVG overlay and raster tiles share Web Mercator coordinates.
const mapView = { x: 0, y: 0, width: 800, height: 520 };
const mercatorY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
const north = mercatorY(44.515), south = mercatorY(44.335);
const centerX = (26.1 + 180) / 360, halfWidth = (south - north) * 800 / 520 / 2;
const bounds = { west: centerX - halfWidth, east: centerX + halfWidth, north, south };
const project = ([lon, lat]) => [((lon + 180) / 360 - bounds.west) / (bounds.east - bounds.west) * 800, (mercatorY(lat) - bounds.north) / (bounds.south - bounds.north) * 520];
const tileGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
tileGroup.setAttribute('class', 'map-tiles');
network.append(tileGroup);
function renderTiles() {
  const rect = network.getBoundingClientRect();
  const worldWidth = (bounds.east - bounds.west) * mapView.width / 800;
  const zoom = Math.max(11, Math.min(17, Math.round(Math.log2(rect.width / (256 * worldWidth)))));
  const scale = 2 ** zoom;
  const left = bounds.west + mapView.x / 800 * (bounds.east - bounds.west);
  const right = left + worldWidth;
  const top = bounds.north + mapView.y / 520 * (bounds.south - bounds.north);
  const bottom = top + mapView.height / 520 * (bounds.south - bounds.north);
  const wanted = new Set();
  for (let x = Math.floor(left * scale); x <= Math.floor(right * scale); x++) {
    for (let y = Math.floor(top * scale); y <= Math.floor(bottom * scale); y++) {
      const key = `${zoom}/${x}/${y}`; wanted.add(key);
      if (tileGroup.querySelector(`[data-tile="${key}"]`)) continue;
      const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
      image.dataset.tile = key;
      image.setAttribute('preserveAspectRatio', 'none');
      image.setAttribute('href', `https://tile.openstreetmap.org/${key}.png`);
      image.setAttribute('x', String((x / scale - bounds.west) / (bounds.east - bounds.west) * 800));
      image.setAttribute('y', String((y / scale - bounds.north) / (bounds.south - bounds.north) * 520));
      image.setAttribute('width', String(800 / (scale * (bounds.east - bounds.west)) + .2));
      image.setAttribute('height', String(520 / (scale * (bounds.south - bounds.north)) + .2));
      image.addEventListener('error', () => { get('tile-status').textContent = 'Street map tiles could not load. Metro routes and the station selector remain available.'; });
      tileGroup.append(image);
    }
  }
  for (const tile of tileGroup.children) if (!wanted.has(tile.dataset.tile)) tile.remove();
}
function applyMapView() {
  network.setAttribute('viewBox', `${mapView.x} ${mapView.y} ${mapView.width} ${mapView.height}`);
  for (const marker of network.querySelectorAll('.map-marker')) marker.setAttribute('r', String(4 * mapView.width / 800));
  for (const train of network.querySelectorAll('.map-train')) {
    const size = 6 * mapView.width / 800;
    train.setAttribute('x', String(Number(train.dataset.x) - size / 2)); train.setAttribute('y', String(Number(train.dataset.y) - size / 2));
    train.setAttribute('width', String(size)); train.setAttribute('height', String(size));
  }
  renderTiles();
}
function scaleMap(factor) {
  const width = Math.min(800, Math.max(25, mapView.width * factor));
  const height = width * 520 / 800;
  mapView.x += (mapView.width - width) / 2;
  mapView.y += (mapView.height - height) / 2;
  mapView.width = width; mapView.height = height;
}
function clampMap() {
  mapView.x = Math.min(800 - mapView.width, Math.max(0, mapView.x));
  mapView.y = Math.min(520 - mapView.height, Math.max(0, mapView.y));
}
function changeMapView(action) {
  if (action === 'reset') Object.assign(mapView, { x: 0, y: 0, width: 800, height: 520 });
  else if (action === 'zoom-in' || action === 'zoom-out') scaleMap(action === 'zoom-in' ? .8 : 1.25);
  else {
    const dx = mapView.width * .15, dy = mapView.height * .15;
    if (action === 'left') mapView.x -= dx;
    if (action === 'right') mapView.x += dx;
    if (action === 'up') mapView.y -= dy;
    if (action === 'down') mapView.y += dy;
  }
  clampMap(); applyMapView();
}
document.querySelectorAll('[data-map-action]').forEach(button => button.addEventListener('click', () => changeMapView(button.dataset.mapAction)));
const pointers = new Map();
let gesture;
function startGesture() {
  const points = [...pointers.values()];
  gesture = points.length === 2 ? { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), width: mapView.width } : points.length === 1 ? { ...points[0], startX: mapView.x, startY: mapView.y } : undefined;
}
network.addEventListener('pointerdown', event => {
  if (event.button !== 0 || (event.pointerType !== 'touch' && event.target.closest('.map-marker'))) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  network.setPointerCapture(event.pointerId); startGesture();
});
network.addEventListener('pointermove', event => {
  if (!pointers.has(event.pointerId) || !gesture) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const points = [...pointers.values()];
  if (points.length === 2 && gesture.distance) {
    const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    if (distance > 0) scaleMap(gesture.width * gesture.distance / distance / mapView.width);
  } else if (points.length === 1 && 'startX' in gesture) {
    const rect = network.getBoundingClientRect();
    mapView.x = gesture.startX - (event.clientX - gesture.x) * mapView.width / rect.width;
    mapView.y = gesture.startY - (event.clientY - gesture.y) * mapView.height / rect.height;
  }
  clampMap(); applyMapView();
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) network.addEventListener(name, event => { pointers.delete(event.pointerId); startGesture(); });
new ResizeObserver(renderTiles).observe(network);
function renderMap({roads, routes, stations, snapshot}) {
  const namespace = 'http://www.w3.org/2000/svg';
  const layers = document.createElementNS(namespace, 'g');
  for (const [collection, className] of [[routes, 'map-route']]) {
    for (const feature of collection.features) {
      if (feature.geometry.type !== 'LineString') continue;
      const line = document.createElementNS(namespace, 'polyline');
      line.setAttribute('points', feature.geometry.coordinates.map(project).map(pair => pair.join(',')).join(' '));
      line.setAttribute('class', className);
      if (feature.properties.line) line.dataset.line = feature.properties.line;
      const casing = line.cloneNode();
      casing.setAttribute('class', 'map-route-casing');
      layers.append(casing, line);
    }
  }
  for (const station of stations) {
    const marker = document.createElementNS(namespace, 'circle');
    const [x, y] = project(station.coordinates);
    marker.setAttribute('cx', x);
    marker.setAttribute('cy', y);
    marker.setAttribute('r', '4');
    marker.setAttribute('class', 'map-marker');
    marker.dataset.station = station.id;
    const title = document.createElementNS(namespace, 'title');
    title.textContent = station.name;
    marker.append(title);
    marker.addEventListener('click', () => showStation(station, true));
    layers.append(marker);
  }
  network.querySelector('.map-overlay')?.remove();
  layers.setAttribute('class', 'map-overlay');
  network.append(layers);
  mapStation.replaceChildren(new Option('Select a station', ''), ...stations.map(station => new Option(station.name, station.id)));
  mapStation.onchange = () => {
    const station = stations.find(item => item.id === mapStation.value);
    if (station) showStation(station, true);
  };
  get('network-status').textContent = `OpenStreetMap snapshot ${snapshot.slice(0, 10)}. Select a station below.`;
}

function renderStations(results) {
  get('station-count').textContent = itemCount(results.length, 'station');
  stationList.replaceChildren(...results.map((station) => {
    const item = element('li', '');
    item.append(stationButton(station));
    return item;
  }));
  if (!results.length) stationList.append(element('li', 'No matching stations. Try a shorter name or clear the search.', 'empty'));
}

function renderAlerts(results) {
  get('alert-count').textContent = itemCount(results.length, 'sample alert');
  alertList.replaceChildren(...results.map(({ line, state, title, detail }) => {
    const item = element('li', '', 'alert');
    const label = element('p', '', 'alert-label');
    label.append(lineBadge(line), element('span', state));
    item.append(label, element('h3', title), element('p', detail));
    return item;
  }));
  if (!results.length) alertList.append(element('li', 'No sample alerts on this line.', 'empty'));
}

function renderSchedule(data) {
  const namespace = 'http://www.w3.org/2000/svg';
  const group = document.createElementNS(namespace, 'g');
  group.setAttribute('class', 'train-layer');
  for (const train of data.trains) {
    const marker = document.createElementNS(namespace, 'rect');
    const [x,y] = project(train.coordinates), size = 6 * mapView.width / 800;
    marker.dataset.x = x; marker.dataset.y = y;
    marker.setAttribute('x', x - size / 2); marker.setAttribute('y', y - size / 2);
    marker.setAttribute('width', size); marker.setAttribute('height', size);
    marker.setAttribute('class', 'map-train');
    const title = document.createElementNS(namespace, 'title');
    title.textContent = `Estimated ${train.line} train towards ${train.destination}; not live`;
    marker.append(title); group.append(marker);
  }
  network.querySelector('.train-layer')?.remove(); network.append(group);
  get('train-status').textContent = data.valid ? `${data.trains.length} estimated scheduled trains · TPBI snapshot ${data.snapshot} · not live` : 'The timetable snapshot has expired; train estimates are unavailable.';
  const list = get('departures');
  list.replaceChildren();
  if (!selectedStation) return;
  if (!data.valid) list.append(element('li','Timetable unavailable: the snapshot has expired.'));
  else if (!data.departures.length) list.append(element('li','No departures found in the next hour in this snapshot.'));
  else for (const departure of data.departures.slice(0, 6)) {
    const minutes = Math.ceil(departure.waitSeconds / 60);
    list.append(element('li', `${departure.line} towards ${departure.destination} · ${minutes} min${departure.platform ? ` · platform ${departure.platform}` : ''}${departure.estimated ? ' · estimated time' : ' · scheduled time'}`));
  }
}
function refreshSchedule() {
  const query = selectedStation ? `?${new URLSearchParams({station:selectedStation.id})}` : '';
  return load('schedule', `/api/v2/schedule${query}`, renderSchedule, () => {get('train-status').textContent = 'Scheduled trains could not load.'; get('departures').replaceChildren(element('li','Departures unavailable.'));});
}
const refreshMap = () => load('map', '/api/v2/map', renderMap, () => {
  get('network-status').textContent = 'The map could not load.';
});
const refreshStations = () => load('stations', `/api/v2/stations?${new URLSearchParams({ q: query.value })}`, renderStations, () => {
  get('station-count').textContent = 'Stations could not load.';
  stationList.replaceChildren();
});
const refreshAlerts = () => load('alerts', `/api/v1/alerts?${new URLSearchParams({ line: alertLine.value })}`, renderAlerts, () => {
  get('alert-count').textContent = 'Sample alerts could not load.';
  alertList.replaceChildren();
});

query.addEventListener('input', () => {
  cancel('stations');
  cancel('detail');
  failures.delete('detail');
  selectedStation = undefined;
  updateSelection();
  get('station-detail').hidden = true;
  get('station-count').textContent = 'Searching…';
  clearTimeout(queryTimer);
  queryTimer = setTimeout(refreshStations, 180);
});
alertLine.addEventListener('change', refreshAlerts);
retry.addEventListener('click', () => {
  if (failures.has('map')) refreshMap();
  if (failures.has('schedule')) refreshSchedule();
  if (failures.has('stations')) refreshStations();
  if (failures.has('alerts')) refreshAlerts();
  if (failures.has('detail') && selectedStation) showStation(selectedStation);
});
refreshMap();
refreshSchedule();
setInterval(() => { if (!document.hidden) refreshSchedule(); }, 60000);
refreshStations();
refreshAlerts();
