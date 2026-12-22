# NexusFlow release report

[Public repository](https://github.com/sachinpullakat/nexusflow) · [Interactive demo](https://public-demo-orcin.vercel.app) · [Portfolio](PORTFOLIO_RELEASE.md)

## Publication and hosted checks

[v1.0.0](https://github.com/sachinpullakat/nexusflow/releases/tag/v1.0.0) points to [50477df7c2babeba44019f33d4ecabcb4b60737a](https://github.com/sachinpullakat/nexusflow/commit/50477df7c2babeba44019f33d4ecabcb4b60737a). The release and portfolio reports follow that tested commit on main. An anonymous GitHub tree comparison matched all 90 paths at the release revision.

- **Passed** · [Standard run](https://github.com/sachinpullakat/nexusflow/actions/runs/50982678120) and [manual multi-node run](https://github.com/sachinpullakat/nexusflow/actions/runs/50982684445) on Ubuntu 24.04. Both ran Go race tests, frontend lint, typecheck, build, browser tests, cross-process tracing, govulncheck, Compose, monitoring and kind.
- **Hosted recovery** · Four of eight tasks were reassigned. Completion at 24.119 s preceded observed Unknown node readiness at 54.826 s. The separate load test finished 47 workflows with 2,256 tasks in 43.996 s. CPU reached 164% of its request. Ready workers rose from two to five and returned to two. All nodes shared a single runner.
- **Failed and resolved** · [First push](https://github.com/sachinpullakat/nexusflow/actions/runs/50982203627) and [first dispatch](https://github.com/sachinpullakat/nexusflow/actions/runs/50982201145) stopped at Chromium installation. Playwright 1.58.2 lacked support for the Ubuntu 26.04 runner. Pinning Ubuntu 24.04 fixed both runs. The local recorded-demo test also needed to wait for the HTTP server before navigation.

## Completed locally

| Check | Observed outcome |
| --- | --- |
| Go | gofmt, go vet, uncached go test ./..., command builds and Windows race tests passed with isolated PostgreSQL. Race coverage included 92.7% for the engine and 10.4% for the store. |
| Dashboard | ESLint, TypeScript and Next.js exports for /console and standalone mode passed. Playwright exercised checkout, retry, failure, replay, cancellation, graph inspection, worker status and mobile width. Trace propagation passed. |
| Deployment | Docker Desktop's status command gave a false negative. The validator now checks the Linux engine directly. Fresh Compose build, smoke, authenticated Prometheus scrape, reader restrictions, Grafana provisioning and live telemetry passed. Single-node kind passed worker replacement and coordinator rollout. |
| Database transport | Coordinator and worker containers used a disposable PostgreSQL 16 database on an internal Docker network. With REQUIRE_DB_TLS enabled, pg_stat_ssl showed six TLS 1.3 sessions. /ready returned ready on PORT 18991. This exercised encryption with a self-signed certificate. Server identity verification was outside this test. |
| Local multi-node evidence | [Captured test](docs/multi-node-validation.txt) on one host recovered four interrupted leases. Completion at 23.419 s preceded observed Unknown readiness at 45.313 s. CPU HPA scaled 2 → 5 → 2 during and after 2,352 synthetic tasks. The database stayed on the survivor. |

## Public deployment after v1.0.0

### Git deployment repair

An automatic Git deployment served HTTP 404 because Vercel treated the repository root as a static site. The previous working upload had been built from the web directory with locally generated assets. Rolling back restored the public alias. [The fix](https://github.com/sachinpullakat/nexusflow/commit/3235cd058e28c6079a05653177586d46b7f8f090) keeps the repository root so the build has both the Go sources and the Next.js project. Only `web/out` is published.

Vercel built that commit from Git, verified the compiler archive and passed the exported homepage, lease recovery and retry checks. After promotion, the public browser test passed and the deployed engine matched the local SHA-256 digest. The [Actions workflow](https://github.com/sachinpullakat/nexusflow/actions/runs/50988425241) uses the same build script plus Playwright. Vercel runs its own export checks independently of Actions. Share the [stable public URL](https://public-demo-orcin.vercel.app) since individual deployments retain their original contents.

### Interactive demo

**Live browser execution verified.** On the public Vercel Hobby alias, Playwright started a fresh order, observed RUNNING and SUCCEEDED, verified the expired reservation lease and transient sync failure, checked two attempts for each and counted four successful DAG nodes. At 390 px it started another run, stopped it and returned to the recording without horizontal overflow. No /v1/ requests were observed. The downloaded WebAssembly file matched the locally compiled SHA-256 digest.

The [browser entry point](cmd/browser/main_js_wasm.go) uses the same Go engine as the distributed deployment. It intentionally abandons a claim and executes simulated jobs in memory. Only one fixed workflow runs at a time per page. The workflow timeout is 18 seconds with a 25-second browser watchdog. No remote work queue, database credentials or arbitrary submissions are exposed. The 26-event recording remains separate. The v1.0.0 tag predates this addition.

**Checks.** Formatting, Go vet including the WebAssembly target, isolated PostgreSQL tests, ESLint, TypeScript and a standalone Next.js build passed. The first Go suite run failed because the isolated database used the wrong port. It passed on rerun with the test server explicitly bound to loopback port 55440. The release race and multi-node results above apply to the tagged distributed stack.

**Free hosting decision.** [Provider comparison and reproduction](docs/cloud.md) covers Render, Koyeb, Neon, Supabase, Oracle and Vercel. Render and Koyeb exclude dedicated workers from free compute. Continuous polling at 0.25 CU for 30 days would require 180 CU-hours against Neon's 100 free. Supabase would still need compute. A free Oracle VM is a potential single-host option without verified account access or capacity. No suitable authenticated free backend was available. The existing Vercel Hobby project serves static assets. No paid plan or infrastructure was activated.

### Original release verification

The Vercel Hobby project built from `web` and returned HTTP 200 with frame denial and content sniffing disabled. Playwright opened the public alias, selected sync, verified two attempts, checked the absence of input fields and API calls, and checked for overflow at 390 px. The recording contains 26 genuine local events. Public visitors cannot submit work. Live submission and execution updates were exercised locally only.

## Security audit

Reviewed staged paths and scanned staged content and Git history with redaction. Gitleaks reported no leaks. No personal home paths, private certificates, live environment files, kubeconfigs or compiled binaries were included. npm audit reported zero vulnerabilities and govulncheck found no reachable vulnerabilities in the tested packages. Actionlint passed. Exact HTTPS origin tests rejected lookalikes, HTTP and null origins. These checks cannot rule out every defect.

## Blocked, skipped and unverified

- No hosted coordinator, worker or managed database was provisioned. The [Render configuration and setup steps](docs/cloud.md) require billing approval. The estimate is $20/month for API, one worker and PostgreSQL before storage and variable costs. Railway has a $5 monthly starting point with usage-dependent costs. No paid resources were requested.
- Cloud migrations, live cross-origin authentication and SSE through a provider proxy, database restore, multi-host failover and sustained capacity remain unverified. Simulated handlers have at-least-once delivery. Real effects require idempotency. No public write endpoint or arbitrary user code is supported.

## Résumé

- Built a distributed DAG scheduler in Go and PostgreSQL with row-level locking, renewable leases and attempt checks that reject stale results.
- Recovered four interrupted tasks on a second kind worker node and verified CPU autoscaling from two to five ready pods and back to two under a 2,352-task synthetic workload.
- Measured 19.11 to 63.66 tasks/s as worker count increased from one to four in a local 36-job burst of simulated 100 ms tasks.
