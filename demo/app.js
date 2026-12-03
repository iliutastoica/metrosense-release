import { alertsForLines, findStations } from './data.js';

const get = (id) => document.getElementById(id);
const query = get('station-query');
const stationList = get('station-list');
const alertLine = get('alert-line');
const alertList = get('alert-list');
let activeStation = '';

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

function showStation(station) {
  activeStation = station.id;
  for (const button of stationList.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.station === activeStation));
  }
  get('detail-title').textContent = station.name;
  get('detail-summary').textContent = `${station.lines.join(' · ')}. ${station.access}.`;
  const matching = alertsForLines(station.lines);
  get('detail-alerts').textContent = matching.length
    ? `Sample line alerts: ${matching.map(({ line, state }) => `${line} ${state.toLowerCase()}`).join(', ')}.`
    : 'No sample alerts on this line.';
  get('station-detail').hidden = false;
}

function renderStations() {
  const results = findStations(query.value);
  get('station-count').textContent = itemCount(results.length, 'station');
  if (!results.some(({ id }) => id === activeStation)) {
    activeStation = '';
    get('station-detail').hidden = true;
  }
  stationList.replaceChildren(...results.map((station) => {
    const item = element('li', '');
    const button = element('button', '');
    button.type = 'button';
    button.dataset.station = station.id;
    button.setAttribute('aria-controls', 'station-detail');
    button.setAttribute('aria-pressed', String(station.id === activeStation));
    const lines = element('span', '', 'badges');
    lines.append(...station.lines.map(lineBadge));
    button.append(element('strong', station.name), lines);
    button.addEventListener('click', () => showStation(station));
    item.append(button);
    return item;
  }));
  if (!results.length) stationList.append(element('li', 'No matching stations. Try a shorter name or clear the search.', 'empty'));
}

function renderAlerts() {
  const results = alertsForLines(alertLine.value ? [alertLine.value] : []);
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

query.addEventListener('input', renderStations);
alertLine.addEventListener('change', renderAlerts);
renderStations();
renderAlerts();
