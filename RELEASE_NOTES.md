# NexusFlow v1.0.0

Initial portfolio release of a Go workflow engine with a PostgreSQL-backed DAG scheduler, fenced task leases, retries, tenant-scoped APIs, CLI, Go SDK and a Next.js management console.

- Run the stack with Docker Compose or exercise pod replacement and autoscaling in kind.
- Explore recorded workflow events without granting public write access.
- Inspect Prometheus metrics, Grafana dashboard provisioning and OTLP traces.

[Validation results](FINAL_ENGINEERING_REPORT.md) cover local deployments and synthetic workloads. Execution is at least once. Handlers simulate external effects. The development database and test Kubernetes cluster are unsuitable for durable production data. Review [security guidance](SECURITY.md) before exposing services.
