# NexusFlow engineering report

**Local validation snapshot.** Compose, cross-node recovery and CPU autoscaling passed on one Windows host. See [Actions](https://github.com/sachinpullakat/nexusflow/actions) for hosted runs.

## Implementation
- cmd/coordinator hosts the versioned HTTP API, bearer access control, metrics, SSE and the embedded dashboard. cmd/cli uses pkg/sdk. cmd/worker runs bounded polling slots against PostgreSQL directly.
- internal/engine implements the graph, state machines, cancellation, timeout detection, retry delays, attempt checks and simulated handlers. internal/store contains pgx transactions and schema bootstrap. docs/adr.md documents the consistency model and operational recovery.
- deploy, observability and .github contain deployment and validation templates. benchmarks contains process tests and measurements. tests/e2e.cjs drives the actual console.
- [Exact PowerShell startup, CLI and verification commands](README.md#run-locally) require Go 1.27.5 and PostgreSQL. The local toolchain and isolated PG19 test clusters are ignored under .tools. Test processes have been stopped. Docker is optional for development.

## Multi-node recovery and autoscaling

The clean rerun of `node tests/kind.mjs --multi` exited 0. See [captured test output](docs/multi-node-validation.txt) and [reproduction instructions](README.md#test-node-loss-and-cpu-autoscaling).

| Experiment | Verified outcome |
|---|---|
| Worker node outage | One kind control plane and two Kubernetes v1.32.5 worker nodes ran on one Windows Docker Desktop host. Each worker pod held four 12-second tasks. Pausing the second worker node interrupted four active leases. All four recorded expiry and completed on attempt two on the surviving node. All eight tasks succeeded **23.419 seconds** after initiating the pause. This includes execution time. |
| Node recovery | Kubernetes reported the node as NotReady with Ready condition Unknown at the 45.313-second observation. The workflow had already completed. After unpausing the node the test waited for Ready and confirmed the workflow still showed SUCCEEDED. |
| CPU-driven scaling | Twelve concurrent submitters completed **49 workflows, 2,352 transformation tasks** in 43.434 seconds, including drain. Each workflow carried 48 independent tasks with 1,000-character inputs. The HPA targeted 70% of a 100m CPU request per worker. The highest sampled utilization was 145% of the request. At the 38-second sample the target and ready counts were both five, up from two. A separate pod query showed a 2/3 split across the nodes. |
| Scale-in and restart | At the 94-second sample two replicas were desired and ready, with 21% CPU utilization. Kubernetes emitted SuccessfulRescale events for both directions. A coordinator rollout then preserved the original smoke execution, verified by ID. All three kind nodes were removed. |

**Scope.** This is a local worker-node failure simulation. The test keeps PostgreSQL, the coordinator and Metrics Server on the surviving node. It does not test host failure, database failover, control-plane loss or network partition behavior. The test raises the API rate limit to 30,000 requests/minute and uses a 45-second scale-down stabilization window. Production manifests retain their normal defaults. The CPU target and two-to-eight replica range were unchanged. Only the disposable cluster uses the Metrics Server kubelet certificate exception. These samples are from one run, not a throughput guarantee.

### Defects found and corrected

- The first trial requested five replicas but only two became ready. Scheduler events showed a tainted control plane and two workers blocked by the spread rule. The deployment now uses a hostname spread constraint with nodeTaintsPolicy set to Honor. It excludes nodes with untolerated taints from the skew calculation. A live patch unblocked the three Pending pods. The clean run above used the corrected manifest from startup.
- A restart assertion originally searched only the newest 30 runs. After the load pushed the smoke execution off that page, the assertion failed. The test now retrieves the original ID directly and checks both identity and terminal state.

### CI verification

For publication, hosted results and live demo verification see the [release report](RELEASE_REPORT.md). The workflow now has read-only repository permissions and a manual multi_node input. Push and pull request checks retain the smaller single-node test. Actionlint v1.7.7 passed locally. Strict Kubeconform validation passed all eight resources against Kubernetes 1.32.0.

- Local Windows checks passed with an isolated PostgreSQL 19 instance. Ran gofmt -l cmd pkg internal, go vet ./... and go test -count=1 ./.... The vulnerability scan found no reachable issues in cmd, internal or pkg.
- Linux checks used Dockerfile build stages and PostgreSQL 16 on a private Docker network. Formatting, go vet, go test -count=1 -race -cover ./..., command builds, ESLint and TypeScript passed. Package coverage was 92.7% engine, 38.3% coordinator and 84.2% telemetry. These are local reproductions of workflow steps. GitHub runner setup, repository checkout and event triggers were not tested.

- Regression checks after the fix passed. Playwright in Edge covered both consoles. The cross-process OTLP test passed. The default validation runner passed the monitored Compose stack and the single-node kind test, including pod replacement in 14.054 seconds and a coordinator restart. Final inventory showed no kind clusters or matching test containers, volumes or project networks. Docker Desktop remains running.

## Earlier deployment and monitoring validation

**Post-restart result - passed on Docker Desktop and a disposable single-node kind cluster.** The previous WSL startup blocker cleared after Windows restarted. The Linux engine reported Docker 29.10.2 on x86_64 with 14 logical CPUs and 8,032,428,032 bytes of memory. Compose v5.8.1, kind v0.29.0, kubectl v1.32.5 and Kubernetes v1.32.5 were used. [Selected output](docs/deployment-validation.txt) | [Reproduction steps](README.md#validate-compose-and-local-kubernetes).

### Results by environment

| Environment | Observed outcome |
|---|---|
| Default Docker Compose | Built the application and ran PostgreSQL 16.16, the coordinator with the Next.js export and two workers. The smoke test verified the console redirect, demo-mode restriction, two healthy heartbeats and successful task execution. After compose down without volume deletion and a fresh up, the original execution was retrievable by ID in SUCCEEDED state. |
| Compose with monitoring | node scripts/validate-local.mjs exited 0. The app and both workers ran with Prometheus, Grafana and the OpenTelemetry Collector. The read-only token received 403 on POST. Grafana returned finite results for all ten configured PromQL queries. The success count increased after a two-task run, the API returned a traceparent and both accepted and exported span counters increased. The tests used Grafana's API. The browser screenshot below comes from the earlier native run. |
| Kubernetes | The pinned kind node reached Ready. The test applied the local PostgreSQL Service and Deployment, generated a Secret, applied deploy/kubernetes.yaml and observed successful rollouts for PostgreSQL, two coordinators and two workers. Smoke tests passed through a service port-forward. |
| Worker interruption | The test deleted both worker pods after observing RUNNING on an eight-second delay task. A different worker completed attempt two and the execution history recorded lease expiry. Deletion request to observed success was **14.132 seconds** in this run, including the handler delay. |
| Coordinator restart | Both coordinator replicas rolled over. A fresh port-forward retrieved the same previously successful execution by ID. The PostgreSQL pod stayed up. |
| Repository checks | gofmt -l cmd pkg internal listed no files. go vet ./..., go test -count=1 ./... and scripts/race-windows.ps1 passed with an isolated PostgreSQL 19 database. The race run measured engine 92.7%, coordinator 38.3% and telemetry 84.2% package coverage. |

### Failure, correction and cleanup

The initial Compose run passed, but kind's all-platform image import failed with a missing content digest. Docker Desktop had cached a multi-platform index without all referenced platform content. tests/kind.mjs now inspects the application image platform, saves the application and PostgreSQL images together with docker image save --platform and imports that archive. The complete rerun passed. The script pins the Kubernetes node image by release digest, isolates kubeconfig, and removes the archive and test cluster. The CI job also invokes the kind test.

After validation, kind reported no clusters and no matching test containers or volumes remained. Docker Desktop was left running. The tagged application image remains available as nexusflow:local. This test used local infrastructure.

The Kubernetes test used emptyDir storage, so it does not establish durability after PostgreSQL pod loss. CPU scaling and worker-node disruption were verified separately above. External ingress and persistent monitoring on Kubernetes remain untested. The monitored deployment was tested on Compose.

### Earlier native validation

The live test used PostgreSQL 19, a coordinator, two Go workers, the exported Next.js console, Prometheus 3.5.0, Grafana 12.1.0 and OpenTelemetry Collector 0.135.0. They ran as separate Windows processes on loopback. The harness used a unique tenant, temporary reader and operator credentials, and fresh monitoring storage. Service addresses and secret paths were adapted for native processes. Compose targets PostgreSQL 16.

| Check | Observed result |
|---|---|
| Go | gofmt -l cmd pkg internal returned no files. go vet ./..., go test -count=1 ./... with TEST_DATABASE_URL and go build -o .tools/ ./cmd/... passed. |
| Deployment configuration | Docker Compose 2.39.4 accepted both the base configuration and compose.observe.yaml override with config -q. Kubeconform 0.7.0 strict validation against Kubernetes 1.32.0 found six valid resources across two files, zero errors or skips. No Kubernetes resources were applied. |
| Metrics | promtool accepted the generated loopback configuration. Prometheus reported the target up. Grafana queried the success count before and after a two-task run and observed an increase. The reader key received HTTP 403 for submission. |
| Traces | otelcol validate passed. Both receiver accepted spans and debug exporter sent spans increased during the live workload. This verifies pipeline activity. The earlier isolated OTLP test separately verified trace identity. |
| Recovery | After a task reached RUNNING, the test terminated both workers it had started, launched replacements and verified success on attempt two. A separate timeout exhausted its retry and failed. Twenty parallel delay tasks completed. In the final run Prometheus sampled peaks of eight busy slots and five ready tasks, one lease expiry, two retries, three failed attempts and one failed workflow. Five-second sampling can miss short peaks. |
| Dashboard | All ten configured PromQL expressions returned finite values through the Grafana datasource proxy. Playwright in Edge found all panel titles and ten distinct queries returning time-series data. [Captured dashboard](docs/grafana.png). |
| Cleanup | Final native harness exited zero. The first runs exposed a missing SQLite data directory, offscreen panels and an already-exited child cleanup bug. The harness now creates the directories, uses a full-height viewport and skips signalled processes during teardown. No temporary reader files remained. |

The monitoring override replaces the previous manual profile. It provisions Grafana, uses a separate tenant reader, mounts secrets and enables OTLP for both services. The CI job now validates both configurations and runs smoke and monitoring tests against Compose. The later Docker and Kubernetes results appear above. [Run instructions](README.md#run-with-observability).

## Previous validation

The race suite, Next.js production build and cross-process tracing passed locally. The Windows restart subsequently enabled container validation.

| Check | Evidence |
|---|---|
| Windows race detector | PowerShell 7 ran scripts/race-windows.ps1 against PostgreSQL 19. All project package tests passed without a race report. Package coverage was 92.7% engine, 38.3% coordinator and 84.2% telemetry. CLI, worker, store and SDK showed 0% in this package-local coverage run. Process tests are separate. |
| Windows workaround | Installed workspace-local WinLibs GCC 16.2.0. A space in the compiler path broke default-manifest linking. A temporary specs file resolved it. Standard race binaries then failed ThreadSanitizer allocation with error 87. The script fixes the image base for test binaries only. Release binaries retain normal linker settings. |
| Docker | Standalone Docker Compose 2.39.4 accepted the default and observe configuration. Checked token interpolation and two worker replicas. Compose build coordinator failed connecting to the missing Windows docker_engine pipe. At that earlier check Docker Engine, Buildx and WSL were absent. See the installation retry above. No local container was built or run during that earlier phase. CGO_ENABLED=0 GOOS=linux cross-compilation produced all three binaries. |
| Web | npm run lint, typecheck and build passed in web. Next.js 16.5.3 exported a static strict TypeScript app with Tailwind, React Flow and Recharts. Playwright in Edge passed tests/console.cjs covering submission, permanent failure, replay, transient retry, cancellation, join completion, node details, chart presence, workers and 390px overflow. tests/e2e.cjs passed against /classic. [Screenshot](docs/dashboard.png). |
| OpenTelemetry | TestOTLP decoded exported protobuf spans. node tests/trace.cjs started the actual coordinator, two workers and a loopback OTLP receiver. Submission and task batches contained the persisted trace ID. The smoke check verified the console redirect, two healthy workers, successful completion and rejection of failure simulation when demo mode is off. |
| Security | go vet passed. The telemetry dependency update exposed a reachable golang.org/x/net finding. Upgraded from v0.63.0 to v0.65.0. Repeated govulncheck on cmd, internal and pkg reported no vulnerabilities. npm audit in web also returned zero. |
| Performance | scripts/measure.ps1 replayed crash and restart with completion in 7.562 seconds. The 36-job bursts reached 19.11, 36.66 and 63.66 synthetic tasks/s with one, two and four workers. Sampled peak working sets were 25.55 MiB coordinator and 17.27 MiB per worker. [Report, raw data, pprof and EXPLAIN](benchmarks/README.md). |

The revised CI workflow includes Linux race tests, frontend build and lint, process and browser checks, vulnerability scanning and a Compose build, startup and smoke test. See the latest deployment results above. Hosted run outcomes are recorded separately in the release report. See the [startup and reproduction instructions](README.md).

## Initial milestone evidence (historical)
Executed git init, go mod init, go get, go mod tidy, gofmt, go fmt ./..., go vet ./..., go build -o .tools/ ./cmd/..., go test -cover ./..., targeted tests, Node browser and load scripts, and govulncheck ./.... The first test build had an incorrect testing.TB pointer. The first real database run caught shadowed workflow IDs in JSON. Concurrent test invocations initially interfered, so recovery tests now create separate schemas. Local sandbox loopback restrictions required running integration checks outside the sandbox. Port 8080 was occupied, so the documented default is 8787.

- Final Go tests passed with real PostgreSQL 19. The engine measured **92.7%** via go test -cover ./internal/engine. The cross-package profile from go test -count=1 "-coverpkg=./..." "-coverprofile=.tools/total.out" ./... included dependencies (15.2%). Filtering to nexusflow/ entries and the mode header yielded **52.7%** via go tool cover. CLI, browser and process tests were separate from coverage.
- TestRecovery raced eight identical submissions, then eight claims. One run and one claim were observed. Cross-tenant reads and cancellation were denied. Reopening the DB pool and abandoning the original job produced reassignment after 6.089 seconds in a timed run. A stale result was rejected and a transient failure retried successfully.
- node benchmarks/run.mjs terminated a worker and restarted the coordinator. The upgraded build reached success after 7.455 seconds including transient retry. At 36 concurrent jobs with two slots each, one, two and four workers delivered **18.51, 36.65 and 60.35 simulated tasks/s**. See [raw measurements and methodology](benchmarks/README.md). A separate Order microbenchmark improved from median 920.6 to 620 ns/op. No CPU, RSS, production load, database query plans or sustained throughput measurements.
- node tests/e2e.cjs passed checkout and failure in headless Edge using Playwright. [Screenshot](docs/console.png). After the graph optimization, the PowerShell CLI smoke test used two workers and examples/order.yaml. It reached SUCCEEDED and returned 19 events. Browser and process benchmarks preceded the final micro-optimization.
- Initial govulncheck reported 32 reachable findings. Upgraded Go 1.25.7 to 1.27.5, pgx 5.8.0 to 5.13.0 and transitive modules. Rebuilt the scanner with the new compiler after a toolchain mismatch. govulncheck v1.11.0 then reported no vulnerabilities. This scan predates the final ID validation optimization. See SECURITY.md for remaining risks.

## Limits and next work
- The workers still use trusted SQL access rather than gRPC. The Next console uses custom components. Its chart is session-local and search covers one page. The classic UI is retained for standalone Go builds. Simulation endpoints require DEMO_MODE=true for fail and transient tasks. No infrastructure termination control is exposed.
- Traces cover HTTP requests and task attempts. The debug collector does not retain traces. Remaining work includes database spans, persistent trace storage and long-duration monitoring under load.
- Registration stores definitions but execution still needs inline content. Failed snapshots serve as dead letters. No separate dead-letter queue, retention, schema upgrades, output passing or compensation. Retry starts the full definition. Attempt history is event-based. The new browser test exercises replay and cancellation. CLI-specific tests remain limited.
- Polling drives expiry, so idle queues without workers do not advance timers. Low-priority runs may starve. Snapshots amplify writes, SSE expands history repeatedly and stale worker rows accumulate. Worker utilization is approximate. Shutdown can abandon in-flight work to lease recovery. No production TLS termination, DB row security, multi-region failover, or per-tenant stream quotas. Audit logs record attempted mutations. No exactly-once external effects.
- Prioritize remote Linux CI, retention, incremental metrics, stronger tenant boundaries and long-duration stress tests.

## Recommended résumé wording
- Implemented a Go DAG scheduler with PostgreSQL-backed leases and concurrent task execution.
- Verified recovery after worker termination and coordinator restart, including stale-result rejection in integration tests.
- Measured 60.4 simulated tasks/s in a local four-worker, 36-job burst.

See RESUME_BULLETS.md for attribution guidance and interview walkthroughs.
