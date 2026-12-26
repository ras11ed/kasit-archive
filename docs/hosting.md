# KASIT Archive hosting

## Netlify

The web project is https://kasit-archive-uj.netlify.app. For builds from the
repository root, netlify.toml selects frontend as the base. A standalone
frontend deployment uses the same settings with the base line omitted.
Manual deployments do not automatically publish changes from integration.

Configure DATABASE_URL, APP_BASE_URL, ADMIN_EMAILS, AUTH0_DOMAIN,
AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET, AUTH0_SECRET, R2_ACCESS_KEY_ID,
R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and R2_ENDPOINT or R2_ACCOUNT_ID
in the project environment for builds and functions. Never include .env in
the deploy directory. APP_BASE_URL must be the public HTTPS origin.

In Auth0, allow the origin plus /auth/callback in Allowed Callback URLs,
and the origin in Allowed Logout URLs and Allowed Web Origins. Retain the
local URLs for development.

## Fikr

The separate Netlify project is kasit-fikr-uj. Team login is intentionally
enabled for production and previews. The public web app cannot use a team
member's interactive login to call this service. Keep AI_SERVICE_URL unset
on the web deployment until a service-to-service connection is available.
Never forward a personal Netlify login or browser cookie to the web backend.

The Netlify entry is ai/netlify/server/index.ts. Hosted processing also
requires the R2 settings above. It saves review snapshots under
fikr-results/v1/ in the private bucket and uses /tmp only for local copies.
The hosted entry skips the local worker's global restart cleanup. Validate
startup and the authenticated health endpoint before directing traffic to it.

### Docker alternative

Build with `docker build -t kasit-ai ./ai` from repository root.
Run a single instance behind HTTPS with a persistent disk mounted on
/data writable by the node user. The default port is 4100. The host can
override PORT. The public health check is GET /health.

Set DATABASE_URL, MISTRAL_API_KEY and AI_SERVICE_TOKEN in the worker secret
store. Use the same Neon database as the web app and a strong random token
shared only with the web backend. Local BGE-M3 downloads its Q8 model on first use.
Allow space for the approximately 570 MB model file plus tokenizer and runtime
memory. For existing archives follow the [index migration](../ai/README.md#upgrading-an-existing-archive)
before switching workers.
Copy any existing ai/results document directories to /data/results over a
private channel before switching over. Stop local processing and allow jobs
to finish before starting the hosted worker. Startup marks interrupted
processing and indexing jobs in the shared database as failed.

After the worker is healthy, configure AI_SERVICE_URL with its HTTPS origin
and AI_SERVICE_TOKEN on Netlify and redeploy. Until then, uploads and
processing retries return 503 before changing storage. Verify login, a small
upload, review, indexing, citations and logout with a test account.

The current multipart route is subject to Netlify's binary request limit
of about 4.5 MB. For larger files use a separately implemented direct R2
transfer with server-side permission and object validation. The local
30 MB limit does not override the hosting limit.
