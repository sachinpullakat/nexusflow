# Hosting NexusFlow

## Public demo on Vercel Hobby

Choose **Run live in browser** to execute a fresh order using the Go engine compiled to WebAssembly. A dedicated browser worker owns one in-memory execution. Two Go goroutines can process independent tasks. The first reservation claim is deliberately abandoned, so lease expiry and retry timing come from the engine. The demo accepts no workflow input, makes no API calls and has no persistent history. Leaving the tab can suspend timers. The workflow has an 18-second limit and the page terminates the worker after 25 seconds. A recording remains available if the engine cannot load.

### Reproduce the interactive build

Install Go and Node as described in the [quick start](../README.md#run-locally). Use a clean checkout with NEXT_PUBLIC_API_ORIGIN unset. Run these commands from the repository root in PowerShell.

```powershell
npm.cmd --prefix web ci
node scripts/build-browser.mjs
$env:STANDALONE_DASHBOARD='1'
npm.cmd --prefix web run build
Remove-Item Env:STANDALONE_DASHBOARD
node tests/recorded.cjs
```

The browser check requires Python 3 and the Playwright setup in the README. The build script writes the Go runtime shim, license and engine to ignored web/public/demo. The Docker console continues to use the authenticated API.

### Production Git deployments

Use the repository root (`.`) and the Other framework preset. The [root configuration](../vercel.json) installs the locked web dependencies and runs [the same build as CI](../scripts/build-vercel.sh). The script compiles the engine, exports Next.js and checks the homepage and an actual recovery run in the exported worker before publishing only `web/out`. When changing Go versions, update the Linux compiler checksum from the official Go downloads page. Keep the production project connected to main and use the stable public alias for sharing.

### Free hosting assessment

| Option | Fit for the distributed stack |
| --- | --- |
| [Render Free](https://render.com/docs/free) | Free web services sleep after inactivity. The free tier excludes background workers and its PostgreSQL expires after 30 days. |
| [Koyeb Free](https://www.koyeb.com/docs/reference/instances) | The free instance cannot run a Worker Service. Combining web and worker lifecycles would interrupt work during sleep. |
| [Neon Free](https://neon.com/pricing) | 100 CU-hours per project per month. With polling that prevents suspension, even 0.25 CU for 720 hours needs 180 CU-hours. Suitable for intermittent demos if compute is stopped between sessions. |
| [Supabase Free](https://supabase.com/pricing) | Managed PostgreSQL is a candidate for a small demo. Separate compute is still needed for both Go processes. |
| [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | A single eligible VM could run Compose with private PostgreSQL. Idle instances can be reclaimed. No authenticated tenancy or available free capacity was verified. A single host would share one failure domain. |

The current [Vercel Hobby](https://vercel.com/docs/plans/hobby) deployment uses static hosting for personal demonstration. Downloading the engine consumes transfer quota. Visitors supply their own compute. No persistent services run inside functions. A future server-backed demo needs a bounded submission API with shared rate limits and a retention policy before public access.

### Recorded evidence

The [public Vercel demo](https://public-demo-orcin.vercel.app) uses the Next.js static export. With no API origin it displays the 26 events in [recording.json](../web/app/recording.json). The recorder stopped a local worker after a lease, started another and required both recovery and a transient retry. No form accepts arbitrary work in this mode. The page needs no database or credentials. To regenerate it, build the Go binaries, set DATABASE_URL to a disposable database with no other workers, run `node scripts/record-demo.mjs` and review the JSON before committing.

For a local reproduction set STANDALONE_DASHBOARD=1 and serve web/out at the root. The normal Go and Docker builds use /console/. The production Git build explicitly clears NEXT_PUBLIC_API_ORIGIN. Use a separate project for an operator console.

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
