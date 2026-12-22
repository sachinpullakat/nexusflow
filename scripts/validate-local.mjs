// A separate Compose project and kubeconfig are used for every invocation.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { delimiter, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { once } from "node:events";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const secret = () => randomBytes(24).toString("hex");
const project = "nfcheck" + secret().slice(0, 10);
const env = {
  ...process.env,
  DEMO_MODE: "false",
  DB_PASSWORD: secret(),
  NF_METRICS_TOKEN: secret(),
  NF_TOKEN: secret(),
  GRAFANA_PASSWORD: secret(),
};
if (process.platform === "win32") {
  const path = process.env.PATH;
  for (const k of Object.keys(env))
    if (k.toLowerCase() === "path") delete env[k];
  env.PATH = [
    resolve(".tools/bin"),
    "C:\\Program Files\\Docker\\Docker\\resources\\bin",
    path,
  ].join(delimiter);
}
function run(command, args, capture = false, timeout = 1200000) {
  return execFileSync(command, args, {
    env,
    windowsHide: true,
    timeout,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  })?.trim();
}
const compose = (args, capture) =>
  run("docker", [
    "compose", "-p", project, "-f", "docker-compose.yml",
    "-f", "compose.observe.yaml", ...args,
  ], capture);
run("docker", ["compose", "-f", "docker-compose.yml", "config", "-q"]);
compose(["config", "-q"]);
run("kind", ["version"]);
run("kubectl", ["version", "--client"]);
console.log("Compose configurations and client tools verified");
if (run("docker", ["info", "--format", "{{.OSType}}"], true, 30000) !== "linux")
  throw Error("Linux Docker engine required");
for (const port of [8787, 9090, 3000, 8888]) {
  const server = createServer();
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  server.close();
  await once(server, "close");
}
try {
  compose(["up", "--build", "--wait", "--wait-timeout", "180"]);
  run(process.execPath, ["tests/smoke.mjs"]);
  run(process.execPath, ["tests/observe.mjs"]);
  const image = compose(["images", "-q", "coordinator"], true).split(/\s+/)[0];
  if (!image) throw Error("Missing coordinator image");
  run("docker", ["tag", image, "nexusflow:local"]);
} finally {
  compose(["down", "-v"]);
}
run(process.execPath, ["tests/kind.mjs"]);
console.log("Compose and Kubernetes validation passed");
