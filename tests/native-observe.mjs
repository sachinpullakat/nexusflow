// Windows validation harness. Use an isolated local DATABASE_URL and free ports.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, copyFile, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const { DATABASE_URL } = process.env;
assert(DATABASE_URL, "set DATABASE_URL to an isolated test DB");
const root = resolve(".tools/observe"),
  dir = join(root, "trial-" + randomUUID());
const prom = join(root, "prometheus-3.5.0.windows-amd64");
const grafana = resolve(
  process.env.GRAFANA_HOME || join(root, "grafana-v12.1.0"),
);
const children = [],
  reader = randomUUID(),
  operator = randomUUID(),
  tenant = randomUUID(),
  password = randomUUID();
const keyPath = join(dir, "reader");
const api = {
  DATABASE_URL,
  DEMO_MODE: "false",
  LISTEN: "127.0.0.1:8787",
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:4318",
};
const keys = JSON.stringify({
  [reader]: { Tenant: tenant, Role: "reader" },
  [operator]: { Tenant: tenant, Role: "operator" },
});
const credentials = {
  NF_TOKEN: operator,
  NF_METRICS_TOKEN: reader,
  GRAFANA_PASSWORD: password,
};
function start(file, args, env = {}) {
  const child = spawn(file, args, {
    windowsHide: true,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let tail = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      tail = (tail + chunk).slice(-3500);
    });
  child.on("exit", (code) => {
    if (code)
      console.error(
        file,
        code,
        tail
          .replaceAll(reader, "***")
          .replaceAll(operator, "***")
          .replaceAll(password, "***"),
      );
  });
  return child;
}
async function test(name, ext = "mjs") {
  const child = spawn(process.execPath, ["tests/" + name + "." + ext], {
    windowsHide: true,
    stdio: "inherit",
    env: { ...process.env, ...credentials },
  });
  const watch = setInterval(() => {
    if (children.some((p) => p.exitCode !== null)) child.kill();
  }, 1000);
  try {
    assert.equal((await once(child, "exit"))[0], 0, name);
  } finally {
    clearInterval(watch);
  }
}
try {
  for (const sub of ["dashboards", "data", "logs", "plugins"])
    await mkdir(join(dir, sub), { recursive: true });
  await copyFile(
    "observability/dashboard.json",
    join(dir, "dashboards/dashboard.json"),
  );
  await writeFile(keyPath, reader);
  const config = (await readFile("observability/prometheus.yml", "utf8"))
    .replace("/run/secrets/metrics_key", keyPath.replaceAll("\\", "/"))
    .replace("coordinator:8787", "127.0.0.1:8787");
  const collector = (
    await readFile("observability/collector.yaml", "utf8")
  ).replaceAll("0.0.0.0", "127.0.0.1");
  await writeFile(join(dir, "prom.yml"), config);
  await writeFile(join(dir, "otel.yml"), collector);
  execFileSync(
    join(prom, "promtool.exe"),
    ["check", "config", join(dir, "prom.yml")],
    { stdio: "inherit" },
  );
  start(join(root, "otelcol.exe"), ["--config=" + join(dir, "otel.yml")]);
  start(join(prom, "prometheus.exe"), [
    "--config.file=" + join(dir, "prom.yml"),
    "--storage.tsdb.path=" + join(dir, "db"),
    "--web.listen-address=127.0.0.1:9090",
  ]);
  start(join(grafana, "bin/grafana.exe"), ["server", "--homepath", grafana], {
    GF_SERVER_HTTP_ADDR: "127.0.0.1",
    GF_SECURITY_ADMIN_PASSWORD: password,
    GF_PATHS_DATA: join(dir, "data"),
    GF_PATHS_LOGS: join(dir, "logs"),
    GF_PATHS_PLUGINS: join(dir, "plugins"),
    GF_PATHS_PROVISIONING: resolve("observability/provisioning"),
    GF_ANALYTICS_REPORTING_ENABLED: "false",
    GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
    GF_PLUGINS_PREINSTALL_DISABLED: "true",
    PROMETHEUS_URL: "http://127.0.0.1:9090",
    DASHBOARD_DIR: join(dir, "dashboards"),
  });
  start(".tools/coordinator.exe", [], { ...api, API_KEYS: keys });
  const restart = () => start(".tools/worker.exe", [], api);
  const workers = [restart(), restart()];
  for (let i = 0; i < 120; i++) {
    if (children.some((p) => p.exitCode !== null))
      throw Error("service failed");
    if (
      await fetch("http://127.0.0.1:8787/ready")
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await wait(250);
  }
  await test("smoke");
  await test("observe");
  if (process.env.CHECK_RECOVERY === "1") {
    const { exercise } = await import("./monitor-recovery.mjs");
    await exercise(workers, operator, restart);
  }
  if (process.env.CHECK_GRAFANA_UI === "1") await test("grafana", "cjs");
} finally {
  await Promise.all(
    children.map(async (p) => {
      if (p.exitCode === null && p.signalCode === null && p.pid) {
        const stopped = once(p, "exit");
        p.kill();
        await stopped;
      }
    }),
  );
  await unlink(keyPath).catch(() => {});
}
