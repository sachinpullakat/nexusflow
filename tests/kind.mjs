import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import assert from "node:assert/strict";
import { configure, exercise, metricsImage } from "./multi.mjs";
const multi = process.argv.includes("--multi");
const name = "nexusflow-" + randomBytes(5).toString("hex");
const dir = mkdtempSync(join(tmpdir(), "nexusflow-"));
const archive = join(dir, "images.tar");
const env = { ...process.env, KUBECONFIG: join(dir, "config") };
const run = (program, args, input) =>
  execFileSync(program, args, {
    env,
    input,
    encoding: "utf8",
    stdio: [input ? "pipe" : "ignore", "pipe", "inherit"],
  }).trim();
const kind = (...args) => console.log(run("kind", args));
const kube = (...args) =>
  run("kubectl", ["--context", "kind-" + name, ...args]);
const ready = (app) =>
  console.log(kube("rollout", "status", "deployment/" + app, "--timeout=180s"));
const token = randomBytes(32).toString("hex"),
  password = randomBytes(24).toString("hex");
let forward,
  started = false;
async function tunnel() {
  forward = spawn(
    "kubectl",
    [
      "--context",
      "kind-" + name,
      "port-forward",
      "service/coordinator",
      "8787:8787",
      "--address",
      "127.0.0.1",
    ],
    { env, windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
  );
  for (let i = 0; i < 80; i++) {
    assert.equal(forward.exitCode, null, "port forwarding failed");
    if (
      await fetch("http://127.0.0.1:8787/ready")
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
    await wait(250);
  }
  throw Error("readiness timeout");
}
async function close() {
  if (forward && forward.exitCode === null && forward.signalCode === null) {
    const exit = once(forward, "exit");
    forward.kill();
    await exit;
  }
}
try {
  assert.equal(run("docker", ["info", "--format", "{{.OSType}}"]), "linux");
  started = true;
  kind(
    "create",
    "cluster",
    ...(multi ? ["--config", "tests/cluster.yaml"] : []),
    "--image",
    "kindest/node:v1.32.5@sha256:e3b2327e3a5ab8c76f5ece68936e4cafaa82edf58486b769727ab0b3b97a5b0d",
    "--name",
    name,
    "--kubeconfig",
    env.KUBECONFIG,
    "--wait",
    "180s",
  );
  // Docker Desktop can retain a multi-platform index with only host layers.
  // Export the node platform explicitly so kind never imports missing digests.
  const platform = run("docker", [
    "image",
    "inspect",
    "--format",
    "{{.Os}}/{{.Architecture}}",
    "nexusflow:local",
  ]);
  if (multi) run("docker", ["pull", metricsImage]);
  run("docker", [
    "image",
    "save",
    "--platform",
    platform,
    "-o",
    archive,
    "nexusflow:local",
    "postgres:16-alpine",
    ...(multi ? [metricsImage] : []),
  ]);
  kind("load", "image-archive", archive, "--name", name);
  console.log(kube("get", "nodes"));
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: "nexus" },
    stringData: {
      POSTGRES_PASSWORD: password,
      DATABASE_URL:
        "postgres://postgres:" + password + "@db/postgres?sslmode=disable",
      API_KEYS: JSON.stringify({
        [token]: { Tenant: "test", Role: "operator" },
      }),
    },
  };
  run(
    "kubectl",
    ["--context", "kind-" + name, "create", "-f", "-"],
    JSON.stringify(secret),
  );
  const deploy = multi
    ? await configure({ run, kube, name })
    : (file) => kube("apply", "-f", file);
  console.log(deploy("deploy/local/postgres.yaml"));
  ready("postgres");
  console.log(deploy("deploy/kubernetes.yaml"));
  ready("coordinator");
  ready("worker");
  await tunnel();
  execFileSync(process.execPath, ["tests/smoke.mjs"], {
    env: { ...env, NF_TOKEN: token },
    stdio: "inherit",
  });
  const headers = { Authorization: "Bearer " + token };
  const runs = async () =>
    (await fetch("http://127.0.0.1:8787/v1/runs", { headers })).json();
  const [before] = await runs();
  assert.equal(before.State, "SUCCEEDED");
  if (multi) {
    await exercise({ run, kube, name, headers });
  } else {
    // Interrupt a live lease only in this newly created cluster.
    const submission = await fetch("http://127.0.0.1:8787/v1/runs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id: "pod-recovery",
        version: 1,
        tasks: [{ id: "slow", type: "delay", delay: 8000, retries: 2 }],
      }),
    });
    assert.equal(submission.status, 200);
    const { ID } = await submission.json();
    async function waitForTask(state) {
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        const run = (await runs()).find((v) => v.ID === ID);
        if (run?.Slots.slow.State === state) return run;
        assert.notEqual(run?.State, "FAILED");
        await wait(250);
      }
      throw Error("Timed out waiting for " + state);
    }
    const original = await waitForTask("RUNNING");
    const interrupted = Date.now();
    console.log(kube("delete", "pods", "-l", "app=worker", "--wait=false"));
    const recovered = await waitForTask("SUCCEEDED");
    assert.equal(recovered.Slots.slow.Attempt, 2);
    assert.notEqual(original.Slots.slow.Worker, recovered.Slots.slow.Worker);
    assert(recovered.Events.some((event) => event.Reason === "lease expired"));
    console.log(
      "Worker pod replacement to completion (ms)",
      Date.now() - interrupted,
    );
    ready("worker");
  }
  await close();
  kube("rollout", "restart", "deployment/coordinator");
  ready("coordinator");
  await tunnel();
  // Load tests push the smoke execution off the first page.
  const persisted = await fetch("http://127.0.0.1:8787/v1/runs/" + before.ID, {
    headers,
  });
  assert.equal(persisted.status, 200);
  const after = await persisted.json();
  assert.equal(after.ID, before.ID);
  assert.equal(after.State, "SUCCEEDED");
  console.log(kube("get", "pods"));
  console.log("kind smoke and coordinator restart passed");
} finally {
  await close();
  try {
    if (started) kind("delete", "cluster", "--name", name);
  } finally {
    rmSync(env.KUBECONFIG, { force: true });
    rmSync(archive, { force: true });
    rmdirSync(dir);
  }
}
