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
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetch(apiUrl(path), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          headers: { Accept: 'application/json' },
        });
        if (response.ok || response.status < 500 || attempt === 1) break;
      } catch (error) {
        if (controller.signal.aborted || attempt === 1) throw error;
      }
    }
    if (!response?.ok) throw new Error('Sample data unavailable');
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

let map;
let mapData;
// Opening years are sourced from UrbanRail's Bucharest history. Lines between
// present-day stations are schematic; individual stations added later are dated separately.
const historySections = [
  [1979,'M1',['Petrache Poenaru','Grozăvești','Eroilor','Izvor','Piața Unirii 1','Timpuri Noi']],
  [1981,'M1',['Timpuri Noi','Mihai Bravu','Dristor 1','Nicolae Grigorescu 1','Titan','Costin Georgian','Republica']],
  [1983,'M3',['Eroilor','Politehnica','Lujerului','Păcii','Preciziei']],
  [1984,'M1',['Petrache Poenaru','Crângași']],
  [1986,'M2',['Piața Unirii 2','Eroii Revoluției','Piața Sudului','Apărătorii Patriei','Dimitrie Leonida','Berceni']],
  [1987,'M2',['Piața Unirii 2','Universitate','Piața Victoriei 2','Aviatorilor','Aurel Vlaicu','Pipera']],
  [1987,'M1',['Crângași','Gara de Nord 1']],
  [1989,'M1',['Gara de Nord 1','Piața Victoriei 1','Ștefan cel Mare','Obor','Piața Iancului','Piața Muncii','Dristor 2']],
  [1991,'M1',['Republica','Pantelimon']],
  [2000,'M4',['Gara de Nord 2','Basarab 2','Grivița','1 Mai']],
  [2008,'M3',['Nicolae Grigorescu 1','1 Decembrie 1918','Nicolae Teclu','Anghel Saligny']],
  [2011,'M4',['1 Mai','Jiului','Parc Bazilescu']],
  [2017,'M4',['Parc Bazilescu','Laminorului','Străulești']],
  [2020,'M5',['Eroilor 2','Academia Militară','Orizont','Favorit','Tudor Vladimirescu','Parc Drumul Taberei','Romancierilor','Constantin Brâncuși','Râul Doamnei']],
  [2020,'M5',['Romancierilor','Valea Ialomiței']],
  [2023,'M2',['Berceni','Tudor Arghezi']],
];
const infillStations = [[1986,'Tineretului'],[1988,'Piața Romană'],[1988,'Constantin Brâncoveanu'],[1992,'Basarab 1'],[1994,'Gorjului']];
const historyYear = get('history-year');
function historyData(year) {
  const byName = new Map(mapData.stations.map(station => [station.name, station]));
  const names = new Set();
  const features = [];
  for (const [opened, line, stops] of historySections) {
    if (opened > year) continue;
    const coordinates = stops.map(name => { names.add(name); return byName.get(name)?.coordinates; }).filter(Boolean);
    if (coordinates.length > 1) features.push({type:'Feature', properties:{line}, geometry:{type:'LineString', coordinates}});
  }
  for (const [opened, name] of infillStations) if (opened <= year) names.add(name);
  return {routes:{type:'FeatureCollection', features}, stations:{type:'FeatureCollection', features:[...names].map(name => byName.get(name)).filter(Boolean).map(station => ({type:'Feature', geometry:{type:'Point', coordinates:station.coordinates}, properties:{id:station.id, name:station.name}}))}};
}
function updateHistory() {
  const year = Number(historyYear.value);
  get('history-label').textContent = year === 2026 ? '2026 · Current network' : `${year} · Historical network, schematic`;
  if (!map?.getSource('metro-routes') || !mapData) return;
  const data = year === 2026 ? {routes:mapData.routes, stations:{type:'FeatureCollection', features:mapData.stations.map(station => ({type:'Feature', geometry:{type:'Point', coordinates:station.coordinates}, properties:{id:station.id,name:station.name}}))}} : historyData(year);
  map.getSource('metro-routes').setData(data.routes);
  map.getSource('metro-stations').setData(data.stations);
}
historyYear.addEventListener('input', updateHistory);
const lineColors = ['match', ['get', 'line'], 'M1', '#ffcc00', 'M2', '#1d69b3', 'M3', '#e31b2c', 'M4', '#508f80', 'M5', '#f59b00', '#ffffff'];

function installLayers() {
  if (!mapData) return;
  if (!map.getSource('metro-routes')) map.addSource('metro-routes', {type: 'geojson', data: mapData.routes});
  if (!map.getLayer('metro-routes')) map.addLayer({id:'metro-routes', type:'line', source:'metro-routes', paint:{'line-color':lineColors, 'line-width':4}});
  const stations = {type:'FeatureCollection', features:mapData.stations.map(station => ({type:'Feature', geometry:{type:'Point', coordinates:station.coordinates}, properties:{id:station.id, name:station.name}}))};
  if (!map.getSource('metro-stations')) map.addSource('metro-stations', {type:'geojson', data:stations});
  if (!map.getLayer('metro-stations')) map.addLayer({id:'metro-stations', type:'circle', source:'metro-stations', paint:{'circle-radius':4, 'circle-color':'#ffffff', 'circle-stroke-color':'#10213b', 'circle-stroke-width':2}});
  updateHistory();
  if (map.getSource('openmaptiles') && !map.getLayer('metro-buildings')) map.addLayer({id:'metro-buildings', type:'fill-extrusion', source:'openmaptiles', 'source-layer':'building', minzoom:14, layout:{visibility:'none'}, paint:{'fill-extrusion-color':'#71829a', 'fill-extrusion-height':['coalesce',['get','render_height'],0], 'fill-extrusion-base':['coalesce',['get','render_min_height'],0], 'fill-extrusion-opacity':0.75}}, 'metro-routes');
}

function renderMap(data) {
  mapData = data;
  mapStation.replaceChildren(new Option('Select a station', ''), ...data.stations.map(station => new Option(station.name, station.id)));
  mapStation.onchange = () => {
    const station = data.stations.find(item => item.id === mapStation.value);
    if (station) showStation(station, true);
  };
  if (!map) {
    try {
      map = new maplibregl.Map({container:network, style:'https://tiles.openfreemap.org/styles/dark', center:[26.1,44.43], zoom:10.8, attributionControl:true});
      map.on('load', installLayers);
      map.on('error', () => {get('tile-status').textContent = 'Map tiles unavailable. Use station lookup below.';});
      map.on('click', 'metro-stations', event => {
        const station = mapData.stations.find(item => item.id === event.features?.[0]?.properties?.id);
        if (station) showStation(station, true);
      });
    } catch {
      get('tile-status').textContent = 'Map unavailable. Use station lookup below.';
    }
  } else if (map.isStyleLoaded()) installLayers();
  get('network-status').textContent = `OpenStreetMap snapshot ${data.snapshot.slice(0, 10)}.`;
}
document.querySelectorAll('[data-map-action]').forEach(button => button.addEventListener('click', () => {
  if (!map) return;
  const action = button.dataset.mapAction;
  if (action === 'zoom-in') map.zoomIn();
  if (action === 'zoom-out') map.zoomOut();
  if (action === 'reset') map.easeTo({center:[26.1,44.43], zoom:10.8, bearing:0, pitch:0});
  const offsets = {left:[-100,0], right:[100,0], up:[0,-100], down:[0,100]};
  if (offsets[action]) map.panBy(offsets[action]);
}));
get('buildings-toggle').addEventListener('click', event => {
  if (!map?.getLayer('metro-buildings')) return;
  const active = event.currentTarget.getAttribute('aria-pressed') !== 'true';
  event.currentTarget.setAttribute('aria-pressed', String(active));
  event.currentTarget.textContent = active ? 'Hide 3D buildings' : 'Show 3D buildings';
  map.setLayoutProperty('metro-buildings', 'visibility', active ? 'visible' : 'none');
  map.easeTo({pitch:active ? 50 : 0, zoom:active ? Math.max(map.getZoom(), 15) : map.getZoom()});
});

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
  const refreshed = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date());
  get('train-status').textContent = data.valid ? `${data.trains.length} timetable-estimated trains · refreshed ${refreshed} · TPBI snapshot ${data.snapshot} · not live` : 'The timetable snapshot has expired; train estimates are unavailable.';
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
  get('train-status').textContent = 'Refreshing timetable estimates…';
  if (selectedStation) get('departures').replaceChildren(element('li', 'Loading departures…'));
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
