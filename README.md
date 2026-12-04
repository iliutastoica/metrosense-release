# MetroSense

MetroSense is a React Native prototype for finding Bucharest metro stations, viewing connecting routes and checking service alerts. I designed the station card to leave the map visible while a rider compares connections. This repository contains the standalone web demo, the TypeScript transit decoders, and their tests.

[Try the connected web demo](https://metrosense-bucharest-iliuta.netlify.app/) · [MetroSense case study](https://iliutastoica.github.io/work/metrosense-platform/) · [Download v0.1.0](https://github.com/iliutastoica/metrosense-release/releases/tag/v0.1.0) · [Release notes](RELEASES.md)

## Try station lookup and alerts

Choose a station on the Bucharest map or search for **Obor** to see its metro lines. The map displays OpenStreetMap street tiles beneath a snapshot of metro routes; drag or use the controls to pan, pinch or use buttons to zoom, and reset the view. Station accessibility is unverified. Train markers and station departure times use a buffered TPBI timetable snapshot; positions and missing stop times are interpolated estimates, not live information. Service alerts are fictional examples, not current travel information. The connected demo reads both datasets from a same-origin API. [Map data and attribution](docs/bucharest-data.md).

Run `npm run dev` in the repository root and open `http://127.0.0.1:4173/` to try the [demo source](demo/) and the same function handler used by the API site. In production, the UI and API are separate Netlify sites. See the [web and Android deployment notes](docs/web-architecture.md) for the routes and a native HTTP contract probe.

## A station lookup

![Obor station selected in MetroSense, with a station card showing connecting tram, bus and trolleybus routes](docs/images/metrosense-obor.webp)

The Obor station card shows connections over the map in the prototype’s development build. Map data © OpenStreetMap contributors. Basemap © CARTO.

![Map options with metro line checkboxes and an accessibility layer](docs/images/metrosense-map-options.webp)

The map options let a rider choose which lines to display and turn the accessibility layer on or off. Map data © OpenStreetMap contributors. Basemap © CARTO.

```mermaid
flowchart LR
    map["Open the map"] --> station["Select a station"]
    station --> connections["Read the station card and connecting routes"]
    map --> layers["Open map options"]
    layers --> access["Filter lines or show the accessibility layer"]
```

## From feed bytes to rider information

The prototype receives GTFS-Realtime bytes at the backend. The backend calls the relevant decoder and sends a JSON projection to the mobile interface. This snapshot contains the three decoder steps.

```mermaid
flowchart LR
    feed["GTFS-Realtime bytes"] --> decoder{"Select a decoder"}
    decoder --> alerts["Service alerts"]
    decoder --> trips["Stop-level trip updates"]
    decoder --> occupancy["Vehicle occupancy"]
    alerts --> json["Backend projects decoded fields to JSON"]
    trips --> json
    occupancy --> json
    json --> app["Mobile interface"]
```

| Decoder | What it reads |
| --- | --- |
| [Service alerts](src/gtfsRtServiceAlerts.ts) | Affected services, active periods, translated messages, and alert details. |
| [Trip updates](src/gtfsRtTripUpdates.ts) | Trip and stop identifiers with arrival or departure updates. |
| [Vehicle occupancy](src/gtfsRtVehicleOccupancy.ts) | Vehicle and trip context, stop status, and occupancy when supplied by the feed. |

## Run the checks

Use Node.js 22.12 or later within the 22.x release line and npm.

```sh
npm ci
npm run check
npm test
```

The tests construct feed messages from scratch. They cover normal decoding, missing optional fields, and malformed or truncated input without requesting a live transit feed or using credentials.

## Related map project

[Bucharest Metro in 3D](https://iliutastoica.github.io/work/bucharest-metro-3d/) is a separate browser map. It uses MapLibre to display metro lines, station connections and lift markers. The [GeoLibre export guide](https://github.com/iliutastoica/GeoLibre-gis-platform/tree/main/docs/examples/bucharest-metro) includes two Python generators that read the local static GTFS archive for a route map and simulated train playback.

## Credits and contribution

Iliuta Stoica conceived MetroSense and designed its architecture, transit features, interaction flows and UI. He used coding agents to assist implementation and review.

The decoders follow the [GTFS-Realtime reference](https://gtfs.org/documentation/realtime/reference/). The prototype uses Bucharest regional transit data distributed by [TPBI](https://gtfs.tpbi.ro/), with Metrorex and STB as the operators for the services described in the case study. The captures use [OpenStreetMap data](https://www.openstreetmap.org/copyright) and a [CARTO basemap](https://carto.com/attribution/index.html). The source data, tiles and images retain their own terms.

[Contributing](CONTRIBUTING.md) · [Rights and attribution](RIGHTS.md)
