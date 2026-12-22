import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

export const metricsImage =
  "registry.k8s.io/metrics-server/metrics-server:v0.7.2";
const key = "nexusflow.test/stable";
export async function configure({ run, kube, name }) {
  const apply = (yaml) =>
    run("kubectl", ["--context", "kind-" + name, "apply", "-f", "-"], yaml);
  const manifest = run("curl", [
    "-fsSL",
    "--retry",
    "2",
    "https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.7.2/components.yaml",
  ]);
  // Check the exact upstream manifest before adapting it for this disposable cluster.
  assert.equal(
    createHash("sha256")
      .update(manifest + "\n")
      .digest("hex"),
    "f103539a54ed72efe66616afc74a8bfaed651703cb3918797599046af5617441",
  );
  // kind's kubelet serving certificates are self-signed. This exception is local only.
  apply(
    manifest
      .replace("- args:", "- args:\n        - --kubelet-insecure-tls")
      .replace(
        "nodeSelector:",
        'nodeSelector:\n        nexusflow.test/stable: "yes"',
      ),
  );
  console.log(kube("get", "nodes", "-L", key));
  return (file) =>
    apply(
      readFileSync(file, "utf8")
        .replaceAll("\r\n", "\n")
        .replace(
          /      containers:\n        - name: (postgres|coordinator)\n/g,
          '      nodeSelector: {nexusflow.test/stable: "yes"}\n      containers:\n        - name: $1\n',
        )
        .replace('RPM: "300"', 'RPM: "30000"')
        .replace(
          "  maxReplicas: 8",
          "  maxReplicas: 8\n  behavior:\n    scaleDown:\n      stabilizationWindowSeconds: 45",
        ),
    );
}
async function until(label, seconds, fn, interval = 1000) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await wait(interval);
  }
  throw Error("Timed out waiting for " + label);
}
export async function exercise({ run, kube, name, headers }) {
  const get = (...args) => JSON.parse(kube("get", ...args, "-o", "json"));
  const state = () => get("hpa", "worker").status;
  const nodes = get("nodes").items;
  const victim = nodes.find((n) => n.metadata.labels[key] === "no").metadata
    .name;
  const stable = nodes.find((n) => n.metadata.labels[key] === "yes").metadata
    .name;
  assert([name + "-worker", name + "-worker2"].includes(victim));
  assert.equal(
    run("docker", [
      "inspect",
      "-f",
      '{{index .Config.Labels "io.x-k8s.kind.cluster"}}',
      victim,
    ]),
    name,
  );
  const pods = get("pods").items;
  assert(
    pods
      .filter((p) => p.metadata.labels.app !== "worker")
      .every((p) => p.spec.nodeName === stable),
  );
  const workers = pods.filter((p) => p.metadata.labels.app === "worker");
  assert.equal(new Set(workers.map((p) => p.spec.nodeName)).size, 2);
  const api = async (id = "", tasks) => {
    const res = await fetch(
      "http://127.0.0.1:8787/v1/runs" + (id ? "/" + id : ""),
      {
        headers,
        method: tasks ? "POST" : "GET",
        body: tasks && JSON.stringify({ id: "trial", version: 1, tasks }),
        signal: AbortSignal.timeout(15000),
      },
    );
    assert.equal(res.status, 200);
    return res.json();
  };
  const job = await api(
    "",
    Array.from({ length: 8 }, (_, i) => ({
      id: "lease" + i,
      type: "delay",
      delay: 12000,
      retries: 2,
    })),
  );
  const active = await until(
    "both workers to claim",
    10,
    async () => {
      const r = await api(job.ID);
      if (Object.values(r.Slots).every((s) => s.State === "RUNNING")) return r;
    },
    150,
  );
  const owners = {};
  for (const pod of workers) {
    for (const line of kube("logs", pod.metadata.name).split("\n")) {
      const event = JSON.parse(line);
      if (event.run === job.ID && event.worker)
        owners[event.worker] = pod.spec.nodeName;
    }
  }
  const lost = Object.keys(active.Slots).filter(
    (id) => owners[active.Slots[id].Worker] === victim,
  );
  assert.equal(lost.length, 4);
  const ready = () =>
    get("node", victim).status.conditions.find((c) => c.type === "Ready")
      .status;
  const start = Date.now();
  console.log(
    "Pausing",
    victim,
    "with",
    lost.length,
    "leases. Survivor:",
    stable,
  );
  run("docker", ["pause", victim]);
  try {
    const completed = await until("cross-node recovery", 80, async () => {
      const r = await api(job.ID);
      assert.notEqual(r.State, "FAILED");
      return r.State === "SUCCEEDED" && r;
    });
    for (const id of lost) {
      assert.equal(completed.Slots[id].Attempt, 2);
      assert.equal(owners[completed.Slots[id].Worker], stable);
      assert(
        completed.Events.some(
          (e) => e.Task === id && e.Reason === "lease expired",
        ),
      );
    }
    console.log(
      "Cross-node completion ms",
      Date.now() - start,
      "reassigned",
      lost.length,
      "total tasks",
      Object.keys(completed.Slots).length,
    );
    await until("node disruption", 90, () => ready() !== "True", 3000);
    console.log(
      "Node Ready condition during pause",
      ready(),
      "elapsed ms",
      Date.now() - start,
    );
  } finally {
    run("docker", ["unpause", victim]);
  }
  await until("node readiness", 90, () => ready() === "True", 3000);
  assert.equal((await api(job.ID)).State, "SUCCEEDED");
  console.log("Node rejoined. Run still succeeded.");
  await scale({ get, state, api, kube });
}

async function scale({ get, state, api, kube }) {
  const start = Date.now();
  let peak = 0,
    maxCPU = 0,
    completed = 0,
    stop = false;
  const sample = () => {
    const h = state(),
      cpu = h.currentMetrics?.[0]?.resource?.current?.averageUtilization;
    const ready = get("deployment", "worker").status.readyReplicas || 0;
    console.log(
      "HPA",
      Math.round((Date.now() - start) / 1000),
      "s cpu%",
      cpu,
      "desired",
      h.desiredReplicas,
      "ready",
      ready,
    );
    if (cpu != null) maxCPU = Math.max(maxCPU, cpu);
    peak = Math.max(peak, ready);
    return { ready, cpu, desired: h.desiredReplicas };
  };
  await until(
    "baseline metrics",
    120,
    () => {
      const x = sample();
      return x.cpu != null && x.ready === 2 && x.desired === 2;
    },
    6000,
  );
  const begin = Date.now();
  const lanes = Array.from({ length: 12 }, async () => {
    while (!stop && Date.now() - begin < 120000) {
      const tasks = Array.from({ length: 48 }, (_, i) => ({
        id: "t" + i,
        type: "transform",
        input: randomBytes(500).toString("hex"),
        retries: 2,
      }));
      const r = await api("", tasks);
      await until(
        "load execution",
        100,
        async () => {
          await wait(900);
          const status = (await api(r.ID)).State;
          assert(["SUCCEEDED", "RUNNING"].includes(status), status);
          return status === "SUCCEEDED";
        },
        100,
      );
      completed++;
    }
  });
  const all = Promise.all(lanes);
  try {
    await Promise.race([
      until(
        "HPA scale out",
        120,
        () => {
          const x = sample();
          return x.ready > 2 && x.ready === x.desired && maxCPU > 70;
        },
        5000,
      ),
      all,
    ]);
  } finally {
    stop = true;
    await all;
  }
  console.log(
    "Load finished",
    completed,
    "runs",
    completed * 48,
    "tasks",
    Date.now() - begin,
    "ms",
  );
  assert(peak > 2 && maxCPU > 70, "Did not observe CPU-driven scale out");
  await until(
    "scale down",
    240,
    () => {
      const x = sample();
      return x.ready === 2 && x.desired === 2 && x.cpu != null && x.cpu < 70;
    },
    8000,
  );
  const changes = kube(
    "get",
    "events",
    "--field-selector",
    "involvedObject.kind=HorizontalPodAutoscaler,reason=SuccessfulRescale",
    "-o",
    "custom-columns=REASON:.reason,MESSAGE:.message",
  );
  console.log(changes);
  assert.match(changes, /above target/i);
  assert.match(changes, /below target/i);
  console.log(
    "Autoscaling passed: peak ready",
    peak,
    "highest sampled CPU%",
    maxCPU,
    "final 2",
  );
}
