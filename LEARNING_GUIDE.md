# Read the engine from the inside out

1. Draw checkout from examples/order.yaml. Pretend you are a single worker. Cross off the two independent roots and ask when receipt becomes ready. In internal/engine/engine.go, Order counts incoming edges, queues roots, and decrements child counts. An unknown parent never unlocks its child. A cycle leaves vertices unvisited. This takes O(V + E) time and space under expected map lookup costs.
2. In the same file, New initializes slots. Refresh scans dependencies and timers in O(V + E). Best scans V tasks for the highest ready priority. Unlike executing one fixed sorted list, this allows new work to start whenever a prerequisite finishes. Read TestFence with a pencil and track the attempt numbers.
3. Now imagine two copies of that loop. Each could pick the same task. Read internal/store/schema.sql and DB.change in store.go. PostgreSQL locks one execution, Go updates its snapshot and the transaction commits. Other claimers skip locked rows. Try moving handler execution into this transaction and explain how it would block another root. Never deploy that experiment.
4. cmd/worker/main.go gives each slot its own polling loop. execute races context cancellation, a renewal ticker and a buffered result channel. Bounded concurrency caps in-flight handlers. Kill the worker in benchmarks/run.mjs and trace how Refresh eventually handles the expired lease. A database outage can lead to repeated work.
5. cmd/coordinator/main.go exposes ServeHTTP. Follow a CLI submission from cmd/cli through pkg/sdk to DB.Submit. Compare retries of a network request with retries of a failed task. The first needs a stable key. The second needs a new attempt number.
6. web/app/page.tsx reads snapshots in follow and computes dependency levels in Graph. Compare the React Flow nodes with the simpler /classic view in cmd/coordinator/index.html. The stats query expands event arrays. Its cost grows with history. Consider maintaining counters transactionally and sending only changed executions.
7. Read tests/e2e.cjs and cmd/coordinator/main_test.go together. The browser proves a real user path. The database test controls interleavings that are hard to reproduce manually.

## Practice
- Add a lowercase transform with a test for mixed-case Unicode. Explain why handler dispatch remains a closed list.
- Make two tasks finish simultaneously and assert that a join becomes ready once. Record the execution events.
- Add a tenant-scoped failed-runs filter, an index and an EXPLAIN comparison. Demonstrate that tenant B cannot find tenant A's run.
- Simulate a payment ledger with a unique business key. Crash after inserting but before acknowledgement. Explain which duplicates the ledger prevents.
- Change worker polling from 20 to 200 ms and rerun the benchmark. Graph p95 and idle query counts separately.
