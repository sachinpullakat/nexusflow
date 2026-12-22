# Interview practice

1. **Why Go?** cmd/worker uses lightweight goroutines, contexts and a single compiled executable.

2. **What is copied into a Job?** Task fields and a slice header for dependencies. The underlying dependency array is treated as immutable.

3. **Why use pointer receivers on Run?** Refresh and Update mutate the current snapshot.

4. **Why a buffered channel?** execute can receive one result even after its caller stops waiting.

5. **Does a select guarantee priority?** No. Concurrent ready cases can win in either order. Database validation is the final guard.

6. **How is concurrency bounded?** Each configured slot executes one job at a time.

7. **Why use atomic.Int32?** Heartbeat reads the busy count while slot goroutines change it.

8. **Why protect counts with a mutex?** Concurrent HTTP handlers update the same map and reset its window.

9. **What does context cancellation do?** It signals cooperative handlers and interrupts context-aware DB calls.

10. **How does Order find roots?** It queues tasks with zero incoming edges.

11. **Why reject duplicate IDs?** Slots uses ID as a map key. Duplicates would conflate states.

12. **What detects a cycle?** Kahn traversal emits fewer vertices than the input contains.

13. **What happens to a missing dependency?** Its child retains an indegree and validation fails.

14. **Is a topological order unique?** No. Independent roots may appear in either order.

15. **How much memory does Order need?** O(V + E) for counts, adjacency lists and queue.

16. **How is a join released?** Refresh checks that every parent slot succeeded.

17. **What happens on terminal failure?** finish marks the task failed and Stop cancels unfinished siblings.

18. **What protects a claim?** DB.change locks the execution row and commits the updated attempt.

19. **Why SKIP LOCKED?** Competing pollers can progress on other executions.

20. **Is scheduling strictly fair?** No. Locked rows can be skipped and sustained priority traffic can starve work.

21. **Why a partial index?** Terminal rows have null due and never need acquisition.

22. **Why index tenant and creation time?** The list endpoint reads recent executions for one tenant.

23. **What does JSONB cost?** Each change reserializes history and can increase storage and WAL traffic.

24. **Why use database time?** A shared clock avoids comparing lease timestamps from different worker machines.

25. **How long is a lease?** Six seconds, with renewal every two seconds.

26. **What fences a stale worker?** Update checks execution, running state, owner and attempt after Refresh.

27. **What happens if the API restarts?** Workers continue using PostgreSQL and clients reconnect.

28. **What happens if all workers stop?** No claim loop advances timers until a worker returns.

29. **What does jitter accomplish?** Retry spreads eligible times across half to all of a capped exponential interval.

30. **Why is delivery ambiguous?** A process can crash after an effect and before recording success.

31. **What does the submission key cover?** One definition within one tenant. A mismatched definition returns conflict.

32. **How does replay differ?** Replay submits a failed definition as a fresh execution with a new key.

33. **Why return 404 across tenants?** The scoped lookup does not reveal whether another tenant owns that ID.

34. **What can a reader do?** Read tenant runs, shared worker status and metrics. POST requires operator.

35. **How is command injection limited?** Order accepts only fixed handler types and Execute launches no commands.

36. **What does SSE send?** A page of runs and aggregate statistics roughly once per second.

37. **Why avoid task IDs in metrics?** They create potentially unbounded time series.

38. **How is throughput calculated?** benchmarks/run.mjs divides completed tasks by observed batch duration.

39. **Why distrust p99 here?** With 36 observations nearest-rank p99 is the maximum.

40. **What does readiness check?** The coordinator pings PostgreSQL. Liveness only checks HTTP response.

41. **Why can CPU autoscaling miss load?** Delay handlers mostly wait. Queue age could be a better scaling signal.

42. **How would you verify a recovery regression?** Run TestRecovery against a dedicated database and then kill actual processes with the Node harness.

43. **How could a workflow finish before Kubernetes detected node failure?** PostgreSQL lease deadlines are independent of Kubernetes heartbeat checks. In the local test the surviving worker finished the run after 23.419 seconds. The test observed the paused node's Ready condition change to Unknown after 45.313 seconds.

44. **Why did the HPA request five workers while only two were ready?** The spread calculation included a control-plane node with an untolerated taint. Kubernetes could not schedule there or add a second pod on either worker without exceeding the allowed skew. Setting nodeTaintsPolicy to Honor excluded that control-plane node.

45. **How can CPU utilization reach 145%?** The denominator is the requested CPU. Here 145 millicores per pod is 145% of the 100m request. At a 70% target the proportional recommendation rounds two times 145 divided by 70 up to five replicas.
