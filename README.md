# MetroSense

I built MetroSense to explore how riders in Bucharest could use a single map for metro stops, connections and service alerts. This repository publishes the TypeScript decoders that the prototype uses for service alerts, stop-level trip updates and vehicle occupancy. The tests construct their feed messages in code and run without transit access or credentials.

Iliuta Stoica conceived MetroSense and designed its architecture, transit features, interaction flows and UI. He used coding agents to assist implementation and review.

[MetroSense case study](https://iliutastoica.github.io/work/metrosense-platform/) · [Release notes](RELEASES.md) · [Contributing](CONTRIBUTING.md)

## Run the checks

Use Node.js 22.12 or later within the 22.x release line and npm.

```sh
npm ci
npm run check
npm test
```

The decoders accept GTFS-Realtime message bytes. The tests cover route, stop and vehicle fields, plus behavior for missing, truncated and malformed messages. This release covers the decoders and their tests. The mobile app, backend and live integrations are outside its scope.

## Data and map credits

The wire format follows the [GTFS-Realtime reference](https://gtfs.org/documentation/realtime/reference/). The MetroSense prototype uses Bucharest regional transit data distributed by [TPBI](https://gtfs.tpbi.ro/), with Metrorex and STB as the operators for the services described in the case study. The linked case-study captures credit [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [CARTO](https://carto.com/attribution/index.html). Those datasets, tiles and images retain their own terms.

See [Rights and attribution](RIGHTS.md) for reuse permissions.
