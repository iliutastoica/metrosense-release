# MetroSense web and Android deployment

The target deployment uses two Netlify sites in the personal account. The current live deployment still serves the UI and API from one site; after the separate API site is created and deployed, publish the UI configuration so browser calls use the BFF domain. The UI site then serves static files only. The API site runs the public read-only API as a Netlify Serverless Function. Both web and native Android clients call that API site directly.

```mermaid
flowchart LR
    web["Static web UI"] -->|"HTTPS + allowlisted browser Origin"| bff["MetroSense API BFF\nNetlify Function"]
    android["Android / React Native"] -->|"HTTPS, no client secret"| bff
    bff --> map["Bundled OSM and Metrorex/TPBI snapshot"]
    bff --> alerts["Fictional demo alerts"]
```

The BFF boundary gives web and mobile a stable API contract while keeping API routing and validation out of the static UI. The current routes only return public, read-only data. They do not call an upstream provider and need no credentials.

## Deploy as two sites

Create a second site in the personal Netlify account, named `metrosense-bff-iliuta`, and use its site ID for the API deployment. The UI site publishes `demo/` using [`netlify.toml`](../netlify.toml). The API site publishes `bff-public/` and deploys `netlify/functions/` using [`netlify-bff.toml`](../netlify-bff.toml). Deploy the API site first, then the UI; this keeps the function out of the UI deployment and avoids switching the UI before the API is available.

```sh
npx --yes netlify-cli@27.20.1 deploy --prod --site <BFF_SITE_ID> --config netlify-bff.toml
npx --yes netlify-cli@27.20.1 deploy --prod --site <UI_SITE_ID> --dir demo --config netlify.toml
```

The UI reads the public BFF base URL from the `metrosense-api-base` meta element. Change that value together with both CSP and the BFF CORS allowlist if the site names change. For local work, `npm run dev` replaces the deployed BFF URL with the local origin and runs the same handler.

## API contract

| Route | Result |
| --- | --- |
| `GET /api/v2/map` | OpenStreetMap route geometry, selected streets, stations and attribution. |
| `GET /api/v2/stations?q=Obor` | Matching Bucharest stations. |
| `GET /api/v2/stations/obor` | Station details. Accessibility and live alerts are unavailable. |
| `GET /api/v2/schedule?station=obor` | Scheduled departures and estimated train positions from the buffered TPBI timetable. Not real time. |
| `GET /api/v1/stations?q=Civic%20Square` | Legacy synthetic stations. |
| `GET /api/v1/stations/civic-square` | Synthetic station details and example alerts. |
| `GET /api/v1/alerts?line=M3` | Fictional alerts for a line. |

The handler validates methods, route IDs, and query parameters; responses cache for 60 seconds; function config limits traffic to 120 requests per minute per IP and domain. The UI origin is allowed through CORS. An Origin-less native client can call the same read-only API.

**CORS is not authentication.** Browser Origin checks stop other web pages from reading responses in browsers; non-browser clients can omit or forge Origin. The data is public, so the endpoint intentionally uses no client secret. A secret embedded in a web or Android app would be extractable. If later features expose account data or write operations, add real user authentication and server-side authorization before those routes.

## Local API and Android contract probe

```sh
npm run dev
java scripts/AndroidApiSmoke.java http://127.0.0.1:4173
```

The Java smoke probe checks the HTTP contract from a native client. Pass the BFF HTTPS origin to check the deployed service. A JVM probe is not a physical-device or emulator test.

## Data limits

The map uses a bundled OpenStreetMap snapshot and live OpenStreetMap raster tiles. The tile service receives visitors’ IP addresses and the UI site origin. Timetable positions and missing stop times are interpolated estimates from the buffered TPBI GTFS schedule. Alerts are fictional. The feed calendar expires; estimates stop after expiry rather than presenting stale trains as current.

Refresh the timetable by reviewing the latest archive and running `python3 scripts/extract-metro-schedule.py /path/to/BUCHAREST-REGION.zip src/metro-schedule-data.js YYYY-MM-DD`. Conservative duration checks exclude implausible records. Those limits are data-quality filters, not official travel times. Data source: TPBI (Transport Public București-Ilfov), https://gtfs.tpbi.ro/regional/.

[Netlify Functions](https://docs.netlify.com/build/functions/overview/) · [Netlify usage and billing](https://docs.netlify.com/build/functions/usage-and-billing/) · [Legacy plan usage limits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-legacy-plans/legacy-pricing-plans/) · [Android OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)
