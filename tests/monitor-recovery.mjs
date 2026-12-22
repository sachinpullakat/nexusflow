import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Only terminate workers explicitly launched and passed by the native harness.
export async function exercise(workers, operator, restart) {
  const headers = { Authorization: "Bearer " + operator };
  async function api(path, body) {
    const r = await fetch("http://127.0.0.1:8787/v1/" + path, {
      headers,
      body: body && JSON.stringify(body),
      method: body ? "POST" : "GET",
    });
    assert.equal(r.status, 200);
    return r.json();
  }
  async function submit(id, tasks) {
    return (await api("runs", { id, version: 1, tasks })).ID;
  }
  async function until(fn) {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const result = await fn();
      if (result) return result;
      await wait(250);
    }
    throw Error("recovery deadline");
  }
  const lost = await submit("recovery", [
    { id: "lease", type: "delay", delay: 3000, retries: 2 },
  ]);
  await until(
    async () => (await api("runs/" + lost)).Slots.lease.State === "RUNNING",
  );
  for (const child of workers) assert(child.kill());
  restart();
  restart();
  const failed = await submit("deadline", [
    { id: "overdue", type: "delay", delay: 3000, timeout: 1, retries: 1 },
  ]);
  const fanout = await submit(
    "parallel",
    Array.from({ length: 20 }, (_, i) => ({
      id: "job" + i,
      type: "delay",
      delay: 4000,
    })),
  );
  await until(async () => (await api("runs/" + fanout)).State === "SUCCEEDED");
  const recovered = await until(async () => {
    const r = await api("runs/" + lost);
    return r.State === "SUCCEEDED" && r;
  });
  assert.equal(recovered.Slots.lease.Attempt, 2);
  assert.equal((await api("runs/" + failed)).State, "FAILED");
  for (const metric of [
    "busy_slots",
    "queue",
    "expired",
    "retries",
    "task_failures",
    "failed",
  ]) {
    const value = await until(async () => {
      const expr = "max_over_time(nexusflow_" + metric + "[2m])";
      const r = await fetch(
        "http://127.0.0.1:9090/api/v1/query?query=" + encodeURIComponent(expr),
      );
      return Number((await r.json()).data.result[0]?.value[1]);
    });
    console.log(metric, "peak", value);
  }
  console.log("Worker replacement, timeout and backlog confirmed");
}
