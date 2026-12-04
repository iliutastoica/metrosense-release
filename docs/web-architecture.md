# MetroSense web and Android deployment

The connected demo overlays an OpenStreetMap snapshot of Bucharest metro stations and routes on live OpenStreetMap street tiles, plus fictional alerts. The tile service receives visitors’ IP addresses and the site origin. The SVG map supports pointer dragging, pinch zoom and accessible pan, zoom and reset controls. The browser requests them from the Netlify function on its own origin. The public read-only API uses no account or provider credentials. The existing GitHub Pages demo remains available as a standalone portfolio entry point.

## Run on one Netlify site

Import the public repository through the personal GitHub account. The checked-in `netlify.toml` publishes `demo` and deploys the function from `netlify/functions`. The current static files need no build command. Locally, `npm run dev` serves the UI and invokes the same handler without requiring a Netlify account.

```mermaid
flowchart LR
    web["Web UI"] -->|"Same-origin HTTPS"| api["MetroSense API"]
    android["Android app"] -->|"HTTPS"| api
    api --> source["OpenStreetMap snapshot and synthetic alerts"]
```

| Route | Result |
| --- | --- |
| `GET /api/v2/map` | OpenStreetMap route geometry, selected streets, stations and attribution. |
| `GET /api/v2/stations?q=Obor` | Matching Bucharest stations. |
| `GET /api/v2/stations/obor` | Station details. Accessibility and live alerts are unavailable. |
| `GET /api/v1/stations?q=Civic%20Square` | Matching stations. Omit `q` for the legacy fictional network. |
| `GET /api/v1/stations/civic-square` | Station details and sample alerts for its lines. |
| `GET /api/v1/alerts?line=M3` | Alerts for one line. Omit `line` for all sample alerts. |

Successful v2 responses carry `source: "openstreetmap"`, while v1 responses carry `source: "synthetic"`. Both contain a `data` field. The handler validates IDs and query parameters, allows GET, and sets a 60-second cache lifetime. The Netlify function config applies a per-IP rate limit. Android can call the same HTTPS routes with a native HTTP client. These public endpoints need no Origin or authorization header.

Run `java scripts/AndroidApiSmoke.java http://127.0.0.1:4173` against the local server, or pass the deployed HTTPS origin. This checks the contract with `HttpURLConnection` on a JVM. A device or emulator run is a separate check.

For provider-backed data, add source timestamps and a visible stale-data state, use bounded upstream timeouts, and keep provider credentials server-side.

## Split the sites when the backend needs an independent release

Use one Netlify site for the UI and one for the API. Give the UI site a same-origin function that forwards approved requests to the API site. A service credential can authenticate that function to a service-only API route. The proxy should discard incoming service-credential headers and set its own header from server configuration. Store the credential on the servers and rotate it independently. Give production and preview separate credentials and allowlists where the hosting plan supports that separation.

A header sent directly by a browser or Android app is public client data. Origin checks and CORS govern browser access. Backend authorization must still validate each request. When features such as synced saved stations need an account, Android can sign in using OAuth authorization code with PKCE and use a short-lived access token. The backend verifies the token signature against the configured issuer’s keys, then checks the issuer, audience, expiry and permissions. Web account features can use a server-managed session with a Secure, HttpOnly cookie and CSRF protection for state changes.

Keep synthetic demo traffic separate from any provider-backed routes. Before connecting live feeds, confirm provider access and usage terms, initialize request limits, and test cache expiry and provider failure. Preserve the existing portfolio link while changing the connected app’s deployment.

[Netlify repository deployment](https://docs.netlify.com/start/quickstarts/deploy-from-repository/) · [Netlify environment variables](https://docs.netlify.com/build/environment-variables/overview/) · [Netlify rate limits](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/) · [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)

The timetable snapshot is derived from the TPBI regional GTFS archive; run `python3 scripts/extract-metro-schedule.py /path/to/BUCHAREST-REGION.zip src/metro-schedule-data.js YYYY-MM-DD` to refresh it after reviewing the archive date. Intermediate stops without times use distance-based interpolation. Train positions interpolate between scheduled stations and are not live. Departures and positions are unavailable after the published calendar expires. Data source: TPBI (Transport Public București-Ilfov), https://gtfs.tpbi.ro/regional/.

Conservative duration and monotonicity checks exclude implausible GTFS timing sequences before rendering estimates; the limits are quality filters, not official travel times.
