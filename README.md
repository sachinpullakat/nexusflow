# NexusFlow
Run dependent tasks across workers and recover unfinished work when a worker disappears.

[v1.0.0](https://github.com/sachinpullakat/nexusflow/releases/tag/v1.0.0) · [Hosted multi-node test](https://github.com/sachinpullakat/nexusflow/actions/runs/50982684445) · **[Run the interactive demo](https://public-demo-orcin.vercel.app)** · Choose **Run live in browser** to watch the Go engine recover a lost lease and retry `sync`. The fixed example runs in memory via WebAssembly. Switch back to the recorded database-backed run at any time. [Build and hosting details](docs/cloud.md).

NexusFlow is a Go workflow engine for exploring a concrete question. If a worker disappears after starting a task, how can another worker finish it without accepting a late result from the first?

**Four interrupted leases recovered on a second worker node.** In a local three-node kind cluster, all eight tasks finished in 23.419 s after a worker node was paused. Kubernetes first reported the node's readiness as Unknown at 45.313 s. Recovery came from lease expiry before that observation. Under CPU load the worker deployment scaled from two ready replicas to five and back to two. [Inspect the test output](docs/multi-node-validation.txt).

[Release report](RELEASE_REPORT.md) | [Portfolio](PORTFOLIO_RELEASE.md) | [Explore 26 recorded events](web/app/recording.json) | [Hosting guide](docs/cloud.md) | [Architecture decisions](docs/adr.md) | [API](docs/openapi.json)

Go workers coordinate through PostgreSQL. The Next.js console shows dependencies, attempts and execution history. OpenTelemetry, Prometheus and Grafana expose traces and metrics. This is a local infrastructure experiment with simulated handlers.

![Live checkout in Edge](docs/dashboard.png)

## Quick start with Docker Compose

In a fresh PowerShell session, generate local credentials once and keep them for volume reuse.

```powershell
$env:NF_TOKEN=[guid]::NewGuid().ToString('N')
$env:DB_PASSWORD=[guid]::NewGuid().ToString('N')
docker compose up --build -d
Set-Clipboard Set-Clipboard $env:NF_TOKEN
```

Open [the dashboard](http://127.0.0.1:8787), paste the key and submit a checkout. Stop with `docker compose down`.

## Run locally
Use Go 1.27.5, Node 24 and an empty development PostgreSQL database. In PowerShell, substitute your connection string and run the following from this directory.

```powershell
npm.cmd --prefix web ci
npm.cmd --prefix web run build
$env:DEMO_MODE='true' # local simulations only
$env:DATABASE_URL='postgres://localhost/nexusflow?sslmode=disable'
$env:NF_TOKEN=[guid]::NewGuid().ToString('N')
$env:API_KEYS=(@{ $env:NF_TOKEN = @{Tenant='lab';Role='operator'} } | ConvertTo-Json -Compress)
go build -o .tools/ ./cmd/...
$workers=1..2 | ForEach-Object { Start-Process .tools/worker.exe -WindowStyle Hidden -PassThru }
$server=Start-Process .tools/coordinator.exe -WindowStyle Hidden -PassThru
Set-Clipboard $env:NF_TOKEN
```

Open [the console](http://127.0.0.1:8787), paste the generated key, connect and select New execution. The first checkout runs inventory and payment in parallel. Receipt waits for both. Try Retry for a transient failure. Failure demonstrates a terminal error. These are simulations.

```powershell
$env:NF_KEY=[guid]::NewGuid().ToString()
$r=.tools/cli.exe submit examples/order.yaml | ConvertFrom-Json
.tools/cli.exe status $r.ID
.tools/cli.exe logs $r.ID
.tools/cli.exe workers list
Remove-Item Env:NF_KEY
$headers=@{Authorization="Bearer $env:NF_TOKEN"}
Invoke-RestMethod http://127.0.0.1:8787/v1/runs -Headers $headers -Method Post -ContentType application/json -Body '{"id":"demo","version":1,"tasks":[{"id":"first","type":"delay","delay":500}]}'
# After experimenting
$workers + @($server) | Stop-Process
```

Alternatively set NF_TOKEN as above, set `$env:DB_PASSWORD=[guid]::NewGuid().ToString('N')` and run `docker compose up --build`. Compose provides the DB, console and two workers. Keep the password for volume reuse. Verified locally with PostgreSQL 16.16, including execution persistence across container recreation.

## How it works
```mermaid
flowchart LR
 Console -->|REST and SSE| Coordinator
 CLI --> Coordinator
 Coordinator --> PostgreSQL
 WorkerA <-->|lease and result| PostgreSQL
 WorkerB <--> PostgreSQL
 Prometheus --> Coordinator
```

```mermaid
sequenceDiagram
 Client->>API: POST /v1/runs with scoped key
 API->>DB: Insert or return existing execution
 Worker->>DB: Lock due execution and commit attempt
 Worker->>Worker: Execute outside transaction
 Worker->>DB: Renew or finish matching attempt
 DB-->>API: Durable snapshot including history
 API-->>Client: SSE
```

```mermaid
stateDiagram-v2
 PENDING --> READY
 READY --> LEASED
 LEASED --> RUNNING
 RUNNING --> SUCCEEDED
 RUNNING --> RETRY_WAIT
 RETRY_WAIT --> READY
 RUNNING --> FAILED
 RUNNING --> CANCELLED
```

All unfinished tasks can be cancelled. Workflow PENDING becomes RUNNING at submission, then SUCCEEDED, FAILED or CANCELLED. Terminal failures remain available for inspection and full replay. External effects would need idempotent handlers.

### Workflow lifecycle

```mermaid
stateDiagram-v2
 PENDING --> RUNNING
 RUNNING --> SUCCEEDED
 RUNNING --> FAILED
 RUNNING --> CANCELLED
```

## Contract
See [OpenAPI](docs/openapi.json). Send JSON with a bearer token. CLI also accepts lowercase YAML. IDs use 1–64 ASCII letters, digits, underscores or hyphens. A definition has a positive version, 1–128 tasks and optional timeout in seconds (default 3600). Each task takes id, type, optional string input, depends array, integer priority (higher first), retries (0–12 additional attempts), timeout in seconds (default 60), delay and backoff in milliseconds and failures for transient simulation. Types include payment, inventory, transform, notify, report, delay, transient and fail. Outputs are inspectable. Dependencies gate ordering only.

Registration stores an immutable (tenant, name, version) entry. Runs take the entire inline definition. Reuse Idempotency-Key only for the same definition. Replay creates a new execution, so choose a fresh key. Use offset in multiples of 30. SSE emits full pages every second. Worker status is cluster-wide.

## Verify and reproduce
Use a dedicated local test database. Stop normal services before running process tests.
```powershell
$env:TEST_DATABASE_URL=$env:DATABASE_URL
go vet ./...
go test -count=1 -cover ./...
go test -race ./... # Linux with cgo. See Windows notes below.
go build -o .tools/ ./cmd/...
npm install --prefix .tools playwright@1.58.2
node tests/e2e.cjs
node tests/console.cjs
node tests/trace.cjs
node benchmarks/run.mjs
```
Edge is used on Windows. On Linux install Playwright Chromium first. The benchmark launches and terminates its own processes, uses port 8787 and leaves synthetic data in the DB. It waits for a claim, kills that worker, restarts the API and requires a second attempt and successful transient retry.

In [one Windows burst](benchmarks/current.txt), 36 concurrent 100 ms jobs finished at 19.11, 36.66 and 63.66 jobs/s with one, two and four workers. [Measurements and limitations](benchmarks/README.md) · [Engineering report](FINAL_ENGINEERING_REPORT.md) · [Design](docs/adr.md) · [Security](SECURITY.md) · [Learning guide](LEARNING_GUIDE.md).

Next steps include incremental events, retention, tenant quotas, distributed trace retention and sustained load testing.
## Dashboard, tracing and tests

The coordinator serves the Next.js static export from web/out under /console/. Start it from the repository root. The embedded fallback remains available at /classic. The Next app uses strict TypeScript, Tailwind, React Flow and Recharts. Chart samples represent completed tasks in the previous minute, sampled once per second since connection, up to 60 samples. Search and filtering operate on the current page.

For Windows race testing with PowerShell 7 and MinGW-w64 GCC on PATH, set TEST_DATABASE_URL and run `pwsh -NoProfile -File scripts/race-windows.ps1`. This Windows-specific fallback uses a fixed image base for temporary test binaries to avoid ThreadSanitizer shadow memory allocation errors. Use ordinary Go builds for releases. On Linux use the standard race command. Run `npm --prefix web run lint` and `npm --prefix web run typecheck` for frontend checks.

## Validate Compose and local Kubernetes

Start Docker Desktop with its Linux engine running. Use a Docker CLI and engine supporting image save --platform. The [verified run](docs/deployment-validation.txt) used Docker 29.10.2 and Kubernetes 1.32.5. After initial WSL setup restart Windows if feature activation is pending. Use Node 24 and make kind and kubectl available on PATH or in .tools on Windows. This workspace has verified kind v0.29.0 and kubectl v1.32.5. Keep ports 8787, 9090, 3000 and 8888 available.

```powershell
node scripts/validate-local.mjs
```

The runner uses desktop-linux on Windows. It generates credentials for a disposable Compose project, builds the images, checks the API, workers and monitoring, and tags the tested coordinator image as nexusflow:local. It removes the disposable project and its volumes before launching a randomly named kind cluster with a separate kubeconfig. It exports the local Linux platform images with docker image save --platform, loads them into kind, creates an ephemeral PostgreSQL database and Secret, and applies deploy/kubernetes.yaml. It checks the console redirect and worker health, deletes both worker pods during execution to verify lease recovery, and checks execution persistence across a coordinator rollout. It tears down its test cluster on exit. The local database uses emptyDir and cannot survive database pod deletion. The single-node smoke test does not exercise CPU scaling. See the separate multi-node experiment below.

## Test node loss and CPU autoscaling

Use a local Linux Docker engine, Node 24, curl, kind 0.29.0 and kubectl 1.32.5. Reserve port 8787. The test creates a disposable cluster with one control plane and two worker nodes. It pauses one of its own worker containers, generates database writes and removes the test cluster afterward. It never uses a pre-existing cluster.

```powershell
$env:Path="$PWD\.tools;$env:Path"
$env:DOCKER_CONTEXT="desktop-linux"
docker build -t nexusflow:local .
docker pull postgres:16-alpine
node tests/kind.mjs --multi
```

On Linux omit the PowerShell environment lines and use the active local Docker context. The harness downloads the Metrics Server 0.7.2 manifest and verifies its SHA-256 digest. It permits self-signed kubelet certificates only in this disposable lab. Database, coordinator and metrics pods stay on the surviving worker node. The worker deployment spans both nodes. An eight-task execution starts before the second node is paused. The test checks expired leases, second attempts on the other node, Kubernetes node condition changes and durable success after rejoining.

The test then launches twelve concurrent submitters of 48-task transformation workflows. It raises the local API rate limit and shortens the scale-down stabilization window to 45 seconds. The actual worker CPU target stays at 70% of a 100m request with two to eight replicas. The test waits for additional ready replicas, successful completion of the load, a return to two replicas and rescaling events in both directions. It checks the original execution by ID after restarting the coordinators. Results vary with CPU and storage speed.

For hosted CI use **Actions → verify → Run workflow** and select **multi_node** after publishing the workflow on the default branch. Ordinary pushes and pull requests use the single-node test. [Engineering report](FINAL_ENGINEERING_REPORT.md)

## Run with observability

The optional Compose override provisions the Grafana dashboard and Prometheus datasource. The default stack still runs with docker compose up --build. For a fresh monitored deployment use PowerShell 7 with Docker Engine, Linux containers and Compose v2. Keep the generated values in the current shell and save them in a secret manager for volume reuse.

```powershell
$env:NF_TOKEN=[guid]::NewGuid().ToString('N')
$env:NF_METRICS_TOKEN=[guid]::NewGuid().ToString('N')
$env:GRAFANA_PASSWORD=[guid]::NewGuid().ToString('N')
$env:DB_PASSWORD=[guid]::NewGuid().ToString('N')
$env:DEMO_MODE='false'
docker compose -f docker-compose.yml -f compose.observe.yaml config -q
docker compose -f docker-compose.yml -f compose.observe.yaml up --build --wait --wait-timeout 180
node tests/smoke.mjs
node tests/observe.mjs
```

Use [NexusFlow](http://127.0.0.1:8787) with NF_TOKEN, [Grafana](http://127.0.0.1:3000/d/nexusflow) with admin and GRAFANA_PASSWORD, and [Prometheus targets](http://127.0.0.1:9090/targets). Keep credentials distinct. The metrics token is a tenant reader and can read run details. Grafana stores the initial password on its persistent volume. Regenerating environment values does not reset existing database or dashboard passwords.

The smoke test expects demo mode off and submits a simulated delay. The monitoring test submits a two-task workflow, checks all ten panel queries through Grafana, checks read-only permissions and verifies Collector counters. It needs Node 24. The Collector uses a debug exporter. For local troubleshooting see [operations](docs/adr.md).

Stop with `docker compose -f docker-compose.yml -f compose.observe.yaml down`. Named volumes persist. The [engineering report](FINAL_ENGINEERING_REPORT.md) covers both Docker Desktop and the native Windows test.

### Reproduce the Windows monitoring test

Build the Go binaries and Next export as in the quick start. Set DATABASE_URL to a dedicated local PostgreSQL database. Stop other coordinators and workers. The test uses ports 8787, 9090, 3000, 4318 and 8888. The workspace-local tools are ignored by Git. For a fresh checkout extract the Windows amd64 releases of [Prometheus 3.5.0](https://github.com/prometheus/prometheus/releases/tag/v3.5.0), [Collector 0.135.0](https://github.com/open-telemetry/opentelemetry-collector-releases/releases/tag/v0.135.0) and [Grafana 12.1.0](https://grafana.com/grafana/download/12.1.0) under .tools/observe. The expected paths are prometheus-3.5.0.windows-amd64/prometheus.exe and promtool.exe in the same folder, otelcol.exe at the root, and grafana-v12.1.0/bin/grafana.exe. Install Edge and Playwright as described above.

```powershell
$env:CHECK_RECOVERY='1'
$env:CHECK_GRAFANA_UI='1'
node tests/native-observe.mjs
```

The optional recovery test stops only its own workers and replaces them. The browser test writes [the Grafana screenshot](docs/grafana.png). The harness stops its child services when finished. Test workflows remain in the isolated database and monitoring data remains in ignored trial directories.

## Repository map

- `internal/engine` defines transitions. `internal/store` locks execution rows and persists attempts. Serializing updates per execution simplifies recovery and limits throughput on wide DAGs.
- `cmd` contains the coordinator, worker and CLI. `pkg/sdk` exposes the Go client.
- `web` contains the dashboard. `observability`, `deploy`, `tests` and `benchmarks` cover operation and validation.

Maintained by [sachinpullakat](https://github.com/sachinpullakat) under the [MIT license](LICENSE).
