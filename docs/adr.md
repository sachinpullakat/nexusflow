# Architecture decisions

## 1. Go and a small process model
Go offers context-aware database I/O, inexpensive goroutines and distribution as binaries. The coordinator embeds static assets and handles authentication. Workers independently poll the same database. Consolidating recovery, scheduling and task mutation in internal/engine removes another service and keeps transitions testable without a network. The cost is that workers need trusted database access and compatible snapshot formats.

## 2. PostgreSQL as authority
internal/store/schema.sql is an idempotent startup migration under an advisory transaction lock. Definitions are keyed by tenant, name and version. Runs hold one execution each with a tenant-scoped unique submission key, JSONB document, due time and priority. Workers upsert heartbeat rows. No separate cache needs reconciliation. Losing database access pauses safe mutations. This favors consistency at the expense of availability during a partition.

## 3. Leases and attempts
DB.change holds a row lock only during snapshot changes. Claim picks a due row in descending priority then creation order. A handler runs after commit. Update checks the database clock and rejects expired or superseded attempts. The next poll discovers retryable failures and schedules capped exponential jitter. Polling costs idle queries and adds latency. LISTEN/NOTIFY could reduce that latency but would still need periodic reconciliation after disconnections.

## 4. Delivery and side effects
Exactly-once delivery would require ensuring an invocation reaches a handler once despite uncertain acknowledgements. Here an attempt can run again after failure, subject to remaining retries, deadlines and worker availability. Transactional updates commit the result and released dependencies together. Idempotent processing means repeating a logical operation leaves the same business result. For an external ledger use a stable business key across attempts and a unique constraint at the ledger. Attempt fencing alone cannot reverse a charge.

## 5. Scaling and operations
A wide DAG can run handlers in parallel but serializes state changes on one row. History increases write amplification. Full JSON event scans per SSE subscriber and offsets on deep pages become expensive. Measure query plans with EXPLAIN (ANALYZE, BUFFERS) on a disposable populated database before splitting tasks and events into indexed tables. Maintain a stable lock order if introducing multirow updates.

### Runbook
- Growing queue. Check /ready and worker heartbeats. Check database pool saturation and lock waits before adding worker replicas. Confirm the deployment has headroom for new connections.
- Repeated expiry. Compare timestamps in history with worker JSON logs. Look for pauses over six seconds or database outages. Confirm enough retries remain before replaying. Inspect side effects first.
- Database outage. Restore connectivity and verify readiness. Restart processes that failed startup. Watch expired attempts and failed runs. Restore from backups in an isolated database before switching traffic.
- Monitoring. Use the Compose override in the README. If panels show no data, check the Prometheus target, then permissions on the metrics secret. Verify the Grafana datasource UID nexus-prom and the dashboard UID nexusflow. Check the collector service logs and local port 8888 for accepted and sent span counters. The receiver stays inside the Compose network.
- Kubernetes requires a real Secret matching deploy/secret.example.yaml, a reachable database, metrics server and an available image replacing nexusflow:local.
## 6. Trace and console boundaries
The coordinator accepts W3C trace context in internal/telemetry.HTTP. The submission stores a traceparent string in the execution. Claim copies it into the job, and Task creates a consumer span for each attempt. The exporter batches OTLP/HTTP protobuf messages. A crash can lose buffered spans. Execution events remain authoritative. Trace headers contain no authorization decisions.

A static Next.js export shares the coordinator origin so bearer tokens stay in page memory. The browser consumes the authenticated response stream with fetch and a decoder. React Flow lays out tasks by longest dependency path and Recharts shows a rolling window. This removes a production Node service but requires rebuilding assets to change the UI.

## 7. Worker placement and autoscaling

The worker Deployment uses a hard hostname spread constraint with maximum skew one. Kubernetes must consider only eligible nodes. In the first three-node trial the scheduler included an empty, tainted control-plane node when computing skew. With one pod on each eligible node, every additional replica became unschedulable. Setting nodeTaintsPolicy to Honor removes that ineligible domain from the calculation. On heterogeneous clusters also check resource availability and node affinity. A desired replica count alone does not prove capacity.

Each worker requests 100 millicores. The CPU autoscaler targets 70% of that request. A 145% observation is approximately 145 millicores per worker. With two replicas the proportional recommendation rounds up to five. New replicas add pollers and PostgreSQL connections. CPU works as a signal for transformation workloads but may miss saturation when handlers mainly wait. For that case evaluate queue age and available slots before raising the replica ceiling.

### Troubleshooting

1. Check kubectl get hpa and kubectl top pods. A missing metric during startup can be transient. Persistent missing values require checking the Metrics Server API and CPU requests on the pods.
2. Compare desired replicas with ready replicas. For Pending pods inspect FailedScheduling events and node taints. Check placement with kubectl get pods -l app=worker -o wide.
3. If tasks are reissued, compare lease expiry events with readiness changes and heartbeat gaps. A database clock drives the lease independent of the node controller. A worker resuming after a pause must not overwrite the replacement result.
4. Reproduce failures only in the disposable kind setup. The test temporarily relaxes kubelet TLS verification inside that isolated cluster and shortens HPA scale-down stabilization. Keep trusted serving certificates and normal stabilization in real deployments.
