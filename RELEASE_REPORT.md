# NexusFlow release report

[Public repository](https://github.com/sachinpullakat/nexusflow) · [Read-only demo](https://public-demo-orcin.vercel.app) · [Portfolio](PORTFOLIO_RELEASE.md)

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

## Public deployment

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
