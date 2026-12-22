# Delivery gates
1. Go 1.25 engine → reject cycles, validate transitions and parallel roots in tests.
2. pgx v5 and PostgreSQL 16 → migrate and persist versioned JSON snapshots with indexed scheduling columns.
3. Workers → fence attempts, expire leases and bound concurrency.
4. HTTP → scoped bearer keys, submit and inspect via SDK and CLI.
5. Real DB → race claims, simulate lost workers and reconnect.
6. Embedded console → stream tenant snapshots and inspect DAG.
7. Package → check metrics, CI and deployment specs where tooling permits.
8. Measure synthetic load after correctness checks.
9. Record evidence, limitations and learning materials.

Each stage builds on the previous one. Serialize mutations per execution to keep dependency changes atomic. Use PostgreSQL for trusted worker coordination to minimize network services.
