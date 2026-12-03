const get = (id) => document.getElementById(id);
const query = get('station-query');
const stationList = get('station-list');
const network = get('network-lines');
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
    const response = await fetch(path, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('Sample data unavailable');
    const body = await response.json();
    if (body.source !== 'synthetic') throw new Error('Unexpected data source');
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
  return load('detail', `/api/v1/stations/${encodeURIComponent(station.id)}`, (data) => {
    get('detail-summary').textContent = `${data.lines.join(' · ')}. ${data.access}.`;
    get('detail-alerts').textContent = data.alerts.length
      ? `Sample line alerts: ${data.alerts.map(({ line, state }) => `${line} ${state.toLowerCase()}`).join(', ')}.`
      : 'No sample alerts on this line.';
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

function renderMap(stations) {
  network.replaceChildren(...Array.from(alertLine.options).filter(({ value }) => value).map(({ value, text }) => {
    const row = element('li', '', 'network-line');
    row.dataset.line = value;
    const stops = element('ul', '', 'map-stops');
    stops.setAttribute('aria-label', text);
    for (const station of stations.filter(({ lines }) => lines.includes(value))) {
      const stop = element('li', '');
      stop.append(stationButton(station, true));
      stops.append(stop);
    }
    const label = element('span', text.split(' · ')[1], 'map-line-label');
    label.prepend(lineBadge(value));
    row.append(label, stops);
    return row;
  }));
  get('network-status').textContent = '';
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

const refreshMap = () => load('map', '/api/v1/stations', renderMap, () => {
  get('network-status').textContent = 'The sample map could not load.';
});
const refreshStations = () => load('stations', `/api/v1/stations?${new URLSearchParams({ q: query.value })}`, renderStations, () => {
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
  if (failures.has('stations')) refreshStations();
  if (failures.has('alerts')) refreshAlerts();
  if (failures.has('detail') && selectedStation) showStation(selectedStation);
});
refreshMap();
refreshStations();
refreshAlerts();
