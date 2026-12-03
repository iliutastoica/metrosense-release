# MetroSense web and Android deployment plan

The public demo reads local fictional stations and alerts. It needs no sign-in, API, or provider credentials. Keep that demo available as the portfolio entry point while developing the connected app.

## Start with one Netlify site

Import the public repository through the personal GitHub account and set the publish directory to `demo`. A build command is unnecessary for the current static files. When the connected web app is ready, add Netlify Functions and make the browser call same-origin `/api/v1/*` routes.

```mermaid
flowchart LR
    web["Web UI"] -->|"Same-origin HTTPS"| api["MetroSense API"]
    android["Android app"] -->|"HTTPS"| api
    api --> cache["Read cache and freshness metadata"]
    api --> source["Approved data providers"]
```

Android can use the same public HTTPS API contract. Keep stations and alerts read-only where they are intended for public use. Start with `GET /api/v1/stations?q=…`, `GET /api/v1/stations/{id}`, and `GET /api/v1/alerts?line=…`. Limit search length and response sizes, validate station IDs and line values, and include a timestamp and source label. Use a short shared cache, bounded upstream timeouts, and a visible stale-data state. Rate-limit public routes and keep provider credentials in server-side configuration.

## Split the sites when the backend needs an independent release

Use one Netlify site for the UI and one for the API. Give the UI site a same-origin function that forwards approved requests to the API site. A service credential can authenticate that function to a service-only API route. The proxy should discard incoming service-credential headers and set its own header from server configuration. Store the credential on the servers and rotate it independently. Give production and preview separate credentials and allowlists where the hosting plan supports that separation.

A header sent directly by a browser or Android app is public client data. Origin checks and CORS govern browser access. Backend authorization must still validate each request. When features such as synced saved stations need an account, Android can sign in using OAuth authorization code with PKCE and use a short-lived access token. The backend verifies the token signature against the configured issuer’s keys, then checks the issuer, audience, expiry and permissions. Web account features can use a server-managed session with a Secure, HttpOnly cookie and CSRF protection for state changes.

Keep synthetic demo traffic separate from any provider-backed routes. Before connecting live feeds, confirm provider access and usage terms, initialize request limits, and test cache expiry and provider failure. Preserve the existing portfolio link while changing the connected app’s deployment.

[Netlify repository deployment](https://docs.netlify.com/start/quickstarts/deploy-from-repository/) · [Netlify environment variables](https://docs.netlify.com/build/environment-variables/overview/) · [Netlify rate limits](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/) · [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)
