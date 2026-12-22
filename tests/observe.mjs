import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { readFile } from "node:fs/promises";
const { NF_TOKEN, NF_METRICS_TOKEN, GRAFANA_PASSWORD } = process.env;
assert(
  NF_TOKEN &&
    NF_METRICS_TOKEN &&
    GRAFANA_PASSWORD &&
    NF_TOKEN !== NF_METRICS_TOKEN,
);
const auth = {
  Authorization:
    "Basic " + Buffer.from("admin:" + GRAFANA_PASSWORD).toString("base64"),
};
const host = "http://127.0.0.1:";
async function get(path, headers = {}) {
  const r = await fetch(host + path, {
    headers,
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw Error(path + " HTTP " + r.status);
  return r;
}
async function until(fn) {
  const deadline = Date.now() + 90000;
  while (true) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await wait(1200);
    }
  }
}
async function query(expr) {
  const path =
    "3000/api/datasources/proxy/uid/nexus-prom/api/v1/query?query=" +
    encodeURIComponent(expr);
  const { data } = await (await get(path, auth)).json();
  assert(data.result.length > 0, expr + " returned no series");
  const value = Number(data.result[0].value[1]);
  assert(Number.isFinite(value), expr + " must be finite");
  return value;
}
const config = JSON.parse(
  await readFile("observability/dashboard.json", "utf8"),
);
await until(async () => {
  const { dashboard } = await (
    await get("3000/api/dashboards/uid/nexusflow", auth)
  ).json();
  assert.equal(dashboard.panels.length, config.panels.length);
  assert.equal(await query('up{job="nexusflow"}'), 1);
});
const denied = await fetch(host + "8787/v1/runs", {
  method: "POST",
  headers: { Authorization: "Bearer " + NF_METRICS_TOKEN },
  body: "{}",
});
assert.equal(denied.status, 403);
console.log(
  "Provisioned dashboard, authenticated scrape and reader restriction passed",
);
async function spans() {
  const text = await (await get("8888/metrics")).text();
  return ["receiver_accepted_spans", "exporter_sent_spans"].map((n) =>
    text
      .split("\n")
      .filter((line) => line.startsWith("otelcol_" + n))
      .reduce((v, line) => v + Number(line.split(" ").at(-1)), 0),
  );
}
const before = await spans(),
  success = await query("nexusflow_success");
const headers = { Authorization: "Bearer " + NF_TOKEN };
const response = await fetch(host + "8787/v1/runs", {
  method: "POST",
  headers,
  body: JSON.stringify({
    id: "monitor-check",
    version: 1,
    tasks: [
      { id: "first", type: "delay", delay: 300 },
      { id: "last", type: "report", depends: ["first"] },
    ],
  }),
});
assert.equal(response.status, 200);
const run = await response.json();
assert.match(run.TraceParent, /^00-[a-f0-9]{32}-[a-f0-9]{16}-/);
await until(async () => {
  const result = await (await get("8787/v1/runs/" + run.ID, headers)).json();
  assert.equal(result.State, "SUCCEEDED");
  assert((await query("nexusflow_success")) > success);
  assert((await query("nexusflow_workers")) >= 2);
  const after = await spans();
  assert(
    after.every((v, i) => v > before[i]),
    "No new collector spans: " + after.join(","),
  );
});
for (const panel of config.panels) {
  const value = await until(() => query(panel.targets[0].expr));
  console.log(panel.title, value);
}
console.log("Live observability passed");
