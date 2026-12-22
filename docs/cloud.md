# Hosting NexusFlow

## Public read-only demo

The [public Vercel demo](https://public-demo-orcin.vercel.app) uses the Next.js static export. With no API origin it displays the 26 events in [recording.json](../web/app/recording.json). The recorder stopped a local worker after a lease, started another and required both recovery and a transient retry. No form accepts arbitrary work in this mode. The page needs no database or credentials. To regenerate it, build the Go binaries, set DATABASE_URL to a disposable database with no other workers, run `node scripts/record-demo.mjs` and review the JSON before committing.

From the repository root run `vercel login`, then link the intended project with `vercel link --cwd web` and run `vercel deploy --cwd web --prod` on a personal Hobby account. For Git import choose the web root, Other framework, npm ci, npm run build and out. The Vercel system variable VERCEL=1 enables root-relative assets. For a local reproduction set STANDALONE_DASHBOARD=1 and serve web/out at the root. The normal Go and Docker builds use /console/. Keep NEXT_PUBLIC_API_ORIGIN empty for the public demo. Only a verified permanent project URL belongs in a résumé.

## Runtime and budget

The coordinator holds SSE connections. Workers poll PostgreSQL and renew six-second leases every two seconds. Run both as long-lived processes. Do not schedule workers in request-scoped functions.

| Option | Practical cost and constraints |
|---|---|
| [Vercel Hobby](https://vercel.com/docs/plans/hobby) | Free within personal, non-commercial plan limits. Use it for static files. |
| [Render compute and database](https://render.com/pricing) | Selected for predictable sizing. A 0.5 CPU, 512 MB API and one equivalent worker at $7 each plus a 0.1 CPU, 256 MB PostgreSQL instance at $6 give a $20/month compute baseline. A second worker adds $7. Storage, bandwidth, taxes and workspace charges may increase totals. |
| [Render free services](https://render.com/docs/free) | Free web instances sleep after 15 minutes without inbound traffic. Free Postgres expires after 30 days. This cannot provide continuous lease recovery. |
| [Railway](https://docs.railway.com/pricing/plans) | Hobby starts at $5/month. Usage beyond the included credit increases the bill. Persistent worker, coordinator and database usage depends on actual CPU, RAM, disk and networking. Keep automatic sleeping disabled for polling and renewal. |

These are planning estimates. Check live prices before provisioning. No paid deployment is required to run the project locally.

## Optional private operator console and persistent Render backend

1. After approving the budget, sign into Render, connect the GitHub repository and choose New Blueprint. Specify [deploy/render.yaml](../deploy/render.yaml). Review every service and disk charge before applying. The file uses [Render's Blueprint fields](https://render.com/docs/blueprint-spec). It has not been applied to a cloud account.
2. Use one region and the [internal database URL](https://render.com/docs/postgresql-creating-connecting). External DB access is disabled. REQUIRE_DB_TLS=true forces encrypted transport for internal self-signed certificates. This does not verify the server's identity. Use verify-full with a trusted CA where available. Only the web service needs an inbound address. The worker has no public endpoint.
3. Generate a fresh random 32-byte key for each role in a password manager. Set API_KEYS privately to JSON mapping each key to an object like `{"Tenant":"portfolio","Role":"operator"}`. The alternative role is reader. DEMO_MODE stays false. Set DASHBOARD_ORIGIN to the exact HTTPS origin of a separate authenticated dashboard, with no slash or path. Keep keys out of build arguments and client variables.
4. The coordinator accepts the provider's PORT unless LISTEN is explicitly set. Both services acquire the migration lock at startup. Check /health, /ready and worker heartbeat before admitting traffic. Render terminates inbound HTTPS. Set only NEXT_PUBLIC_API_ORIGIN to the bare HTTPS API origin in the operator Vercel project, rebuild and check authenticated /v1/events delivery with proxy buffering disabled. This replaces recorded mode in that build.
5. Submit a delay workflow twice with the same Idempotency-Key. Check that the ID matches, state reaches SUCCEEDED, and results survive a coordinator restart. Restrict ingress, add stream quotas, back up PostgreSQL, and test restore before putting sensitive workloads on the service. Platform termination can interrupt handlers. Rely on lease expiry and idempotent business effects.

For self-hosted alternatives see [local and Kubernetes instructions](../README.md).
