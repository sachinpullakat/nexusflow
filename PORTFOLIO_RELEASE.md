# NexusFlow | Fault-tolerant distributed workflow engine

[Source](https://github.com/sachinpullakat/nexusflow) · [Run the browser demo](https://public-demo-orcin.vercel.app) · [Test evidence](FINAL_ENGINEERING_REPORT.md)

NexusFlow runs dependent jobs across concurrent workers. When a worker disappears, another can finish its work while the engine rejects stale results.

## Design and evidence

Go implements the coordinator, workers, CLI and SDK. PostgreSQL stores workflow state, task ownership and history. The coordinator accepts tenant-scoped requests and serves updates over server-sent events. Workers lock an execution, claim eligible tasks and commit before doing the work. The engine checks the attempt again before accepting a result. Next.js, TypeScript and React Flow expose the graph and timeline. Docker Compose and Kubernetes run the stack. Prometheus, Grafana and OpenTelemetry expose metrics and traces.

- Go tests including race detection passed against an isolated database. Browser checks covered execution and tracing. Compose and single-node kind passed deployment and recovery checks. The public Vercel export passed desktop and mobile browser checks with zero API requests.
- [Three-node kind](docs/multi-node-validation.txt) ran on one host. All eight tasks finished 23.419 seconds after a worker node pause. Kubernetes readiness was observed as Unknown at 45.313 seconds. The surviving node had already recovered four leases. A separate CPU test completed 49 runs with 2,352 tasks. Ready workers scaled 2 → 5 → 2 with a shortened stabilization window.
- [Hosted GitHub Actions](https://github.com/sachinpullakat/nexusflow/actions/runs/50982684445) independently recovered four leases in a three-node kind cluster. All eight tasks finished in 24.119 s before readiness was observed as Unknown at 54.826 s. The hosted load test finished 2,256 tasks and scaled 2 → 5 → 2. [Release details](RELEASE_REPORT.md).
- [Windows burst results](benchmarks/current.txt) for 36 synthetic jobs were 19.11, 36.66 and 63.66 tasks/s at one, two and four workers. These measurements describe a single burst. They do not estimate steady-state production throughput.

## Three résumé bullets

- Built a distributed DAG scheduler in Go and PostgreSQL with row-level locking, renewable leases and attempt checks that reject stale results.
- Recovered four interrupted tasks on a second kind worker node and verified CPU autoscaling from two to five ready pods and back to two under a 2,352-task synthetic workload.
- Measured 19.11 to 63.66 tasks/s as worker count increased from one to four in a local 36-job burst of simulated 100 ms tasks.

## Two résumé bullets

- Developed a Go workflow engine with PostgreSQL-backed task leasing, retry scheduling, tenant authorization and an event-driven Next.js console.
- Tested worker loss and recovery in local Kubernetes, recovering four interrupted leases and validating horizontal scaling across 2–5 worker pods.

## 60-second explanation

Imagine checkout reserves stock, charges a payment and issues a receipt. What happens if the worker responsible for one step disappears halfway through? I built NexusFlow to explore that failure. PostgreSQL keeps the dependency graph and grants a worker a limited lease. If renewal stops, a second worker can claim a new attempt. The original worker cannot overwrite that attempt when it comes back. I tested this by pausing a local Kubernetes node that held four leases. All eight tasks completed before Kubernetes reported the node's readiness as unknown. That timing matters because it identifies the application lease as the recovery mechanism. The public demo lets you inspect a real recorded retry without credentials. Real payments would still need idempotency at the payment provider.

## Three-minute walkthrough

**0:00–0:45 · Follow one task.** Open the [demo](https://public-demo-orcin.vercel.app) and select sync. Point out both attempts. Follow the timeline back to the first claim. Explain that the recording came from killing a worker and starting another locally. The trace shows what happened on that run. A visitor cannot enqueue a task.

**0:45–1:30 · Explain ownership.** Draw the coordinator, two workers and one PostgreSQL database. Trace a submission with an idempotency key. Show where [the store](internal/store/store.go) locks the execution and [the engine](internal/engine/engine.go) evaluates dependencies. The transaction ends before the handler runs. Renewal extends a six-second lease every two seconds. Ask what happens if the old worker returns after a new attempt starts. The completion check protects workflow state. An external side effect still needs its own deduplication key.

**1:30–2:15 · Diagnose a failure.** Open the [node test output](docs/multi-node-validation.txt). Compare completion at 23.419 seconds with the later node condition observation. The database and coordinator stayed on the survivor. Point out why a lost database would be a different experiment. Show the successful state after the paused node rejoined.

**2:15–3:00 · Discuss capacity.** Compare one, two and four workers in the burst test. Then show the HPA rescale events from the separate load test. CPU peaked at 145% of the request. A CPU signal can miss a backlog of I/O-bound jobs. Discuss queue age as an additional signal and how locking a whole execution can limit parallel updates inside a large graph.

## Visuals and boundaries

Use the [DAG console](docs/console.png) as the thumbnail. Follow with the [checkout view](docs/dashboard.png) and [Grafana dashboard](docs/grafana.png). Label each as local. The demo runs a fixed workflow using Go WebAssembly in a browser worker. The recorded run remains available. There is no shared backend or persistent browser history. Handlers are simulated, execution is at least once, and the lab does not establish database failover, multi-host availability or production capacity.
