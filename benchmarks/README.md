# Synthetic measurements
Windows 10.0.26300, Core Ultra 5 225H, 14 logical processors, 16,582,443,008 bytes RAM. PostgreSQL 19 loopback, 128 MB shared buffers, 100 connections, default durability settings. Go 1.27.5, Node 24.14.1. Two slots per process, 20 ms idle polling. Each burst submitted 12 then 36 concurrent independent single-task runs, each sleeping 100 ms. Client polls completion every 50 ms. One trial per configuration. See [raw data](upgraded.txt) for every burst and [earlier build](windows.txt).

| Workers | Jobs | Duration ms | Submissions/s | Tasks/s | Submit p50/95/99 ms | Mean completion ms |
|---|---|---|---|---|---|---|
|1|36|1945|1486|18.51|19.2 / 20.5 / 20.8|1029|
|2|36|982|320|36.65|16.2 / 96.7 / 111.6|525|
|4|36|596|1643|60.35|15.7 / 19.5 / 20.1|301|

Submission rates divide batch size by time to last acknowledgement. Completion throughput includes client detection. Mean completion uses database timestamps. Small samples and cold connections make tail latency noisy. The two-worker submission spike merits repeated trials. CPU and RSS were not sampled. No external payment or service performance is implied.

Crash plus coordinator restart to completion took 7455 ms including retry and handler time. The earlier run took 7569 ms.

The isolated three-node Order benchmark used `go test ./internal/engine -bench Order -benchmem -count 3`. Replacing the ID regex with an ASCII loop and preallocating the queue changed median time from 920.6 to 620 ns/op and memory from 80 to 64 B/op. Compare before.txt and after.txt. Distributed trials preceded that micro-optimization.
## Follow-up measurements

[Current raw run](current.txt) used the same synthetic workload with tracing disabled. The process failure scenario completed in 7562 ms. Each row below represents a single 36-job burst.

|Workers|Duration ms|Submissions/s|Tasks/s|Submit p50/95/99 ms|Mean completion ms|
|---|---|---|---|---|---|
|1|1884|2432|19.11|11.4 / 12.0 / 12.1|977|
|2|982|917|36.66|5.0 / 33.8 / 38.6|519|
|4|566|5530|63.66|4.3 / 6.0 / 6.2|292|

Run scripts/measure.ps1 from PowerShell 7 after building the three binaries. [Process samples](resources.csv) cover roughly 14 seconds including restart and idle periods. At approximately 200 ms intervals the highest observed working sets were 25.55 MiB for the coordinator and 17.27 MiB for an individual worker. Last available cumulative CPU times per PID summed to 1.125 CPU seconds, roughly 8% of one logical core averaged over the entire experiment. This undercounts short-lived processes, including one missing CPU reading. PostgreSQL and the load generator are excluded.

[Claim plan](claim-plan.txt) compares an isolated temporary table of 50,000 small snapshots with 500 due rows. PostgreSQL selected a sequential scan and sort without the index (1.651 ms) and a partial index scan with it (0.048 ms). This single warm local transaction excludes contention and network round trips. Reproduce with NF_EXPLAIN=1, TEST_DATABASE_URL set and `go test -v -count=1 ./internal/store`. The experiment rolls back.

[CPU profile](order-profile.txt) is from `go test ./internal/engine -bench Order -cpuprofile .tools/order.prof -o .tools/order.test.exe` followed by `go tool pprof -top -nodecount=8 .tools/order.test.exe .tools/order.prof`. Map hashing and lookups figure prominently. Avoid changing representation until a larger graph workload confirms the benefit.
