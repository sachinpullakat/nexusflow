# Portfolio copy
Adapt these descriptions to the work you can personally explain. Credit AI assistance and distinguish local testing from production use.

- Implemented a Go DAG engine with dependency validation, priority scheduling and concurrent task execution.
- Verified lease recovery across two local Kubernetes worker nodes and CPU autoscaling from two to five ready pods under a 2,352-task synthetic workload.
- Measured 60.4 synthetic tasks/s with four local workers in a 36-job burst and verified crash recovery.

## Two bullets
- Built and tested a Go and PostgreSQL workflow engine with fenced leases and bounded retries.
- Verified checkout execution through Playwright and automated process failure tests with Node.js.

## Short description
A local distributed workflow engine with durable scheduling and a live execution console.

## Portfolio
NexusFlow explores how to recover work after a process dies. PostgreSQL holds execution snapshots and serializes state transitions. Independent workers perform simulated tasks outside transactions. A browser console displays live status and history. Automated tests exercise concurrent submission, tenant boundaries, worker loss and coordinator restart.

## GitHub description
Go DAG scheduler with PostgreSQL leases, retry fencing, SSE monitoring and reproducible failure tests.

## 60-second explanation
Imagine an order that needs payment and inventory before a receipt. NexusFlow validates those dependencies and lets workers run the first two tasks at the same time. Each claim records a worker, an attempt and a deadline in PostgreSQL. If a worker stops renewing, another worker can retry. The original result is rejected if it arrives late. I would demonstrate this with the automated crash scenario and then show the event timeline. The guarantee is at-least-once execution under recovery assumptions. Real payment processing would also need a business idempotency key.

## Three-minute walkthrough
**0–45 seconds.** Open the YAML example. Draw the two roots and receipt join. Explain indegrees and the incomplete ordering that reveals a cycle. Submit twice with the same key and compare run IDs.

**45–90 seconds.** Open DB.change. Explain the row lock, SKIP LOCKED and the priority index. Show how a single JSON snapshot makes task completion and newly ready dependencies atomic. Point out the extra writes when many tasks share a workflow.

**90–135 seconds.** Run the process test. Explain the six-second lease, two-second renewal, retry budget and attempt check. Show why the database can reject a stale update even though an external service could already have observed an effect.

**135–180 seconds.** Compare one and four workers using the 36-job table. Explain handler delay, polling overhead, small sample size and the two-worker latency spike. Finish with tenant isolation tests and the next engineering step of reducing full-history scans.
