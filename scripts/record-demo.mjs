// Run against a private, idle, disposable database.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
const token = randomUUID(),
  children = new Set();
assert(process.env.DATABASE_URL);
function start(name) {
  const p = spawn("./.tools/" + name, [], {
    windowsHide: true,
    env: {
      ...process.env,
      DEMO_MODE: "true",
      API_KEYS: JSON.stringify({
        [token]: { Tenant: randomUUID(), Role: "operator" },
      }),
    },
  });
  children.add(p);
  p.once("exit", () => children.delete(p));
  return p;
}
const body = JSON.stringify({
  id: "Order",
  version: 1,
  timeout: 45,
  tasks: [
    { id: "reserve", type: "inventory", delay: 1100, retries: 2 },
    { id: "payment", type: "payment", depends: ["reserve"], delay: 500 },
    {
      id: "sync",
      type: "transient",
      depends: ["reserve"],
      delay: 400,
      retries: 2,
    },
    { id: "receipt", type: "notify", depends: ["payment", "sync"], delay: 250 },
  ],
});
async function api(id) {
  const r = await fetch(
    "http://127.0.0.1:8787/v1/runs" + (id ? "/" + id : ""),
    {
      method: id ? "GET" : "POST",
      headers: { Authorization: "Bearer " + token },
      body: id ? undefined : body,
    },
  );
  assert.equal(r.status, 200);
  return r.json();
}
try {
  start("coordinator");
  for (let i = 0; i < 80; i++) {
    if (
      await fetch("http://127.0.0.1:8787/ready")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await wait(150);
  }
  const { ID } = await api();
  const lost = start("worker");
  for (let i = 0; i < 100; i++) {
    if ((await api(ID)).Slots.reserve.State === "RUNNING") break;
    await wait(60);
  }
  const exit = once(lost, "exit");
  lost.kill();
  await exit;
  start("worker");
  for (let i = 0; i < 200; i++) {
    const r = await api(ID);
    if (r.State === "SUCCEEDED") {
      assert.equal(r.Slots.reserve.Attempt, 2);
      assert.equal(r.Slots.sync.Attempt, 2);
      assert(r.Events.some((e) => e.Reason === "lease expired"));
      delete r.TraceParent;
      await writeFile(
        "web/app/recording.json",
        JSON.stringify(r, null, 2) + "\n",
      );
      console.log("Captured", r.Events.length, "events");
      break;
    }
    if (i === 199) throw Error("recording timed out");
    await wait(150);
  }
} finally {
  for (const p of children) p.kill();
}
