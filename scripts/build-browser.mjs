// Generate public assets with the same Go compiler and runtime shim.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const root = execFileSync("go", ["env", "GOROOT"], { encoding: "utf8" }).trim();
mkdirSync("web/public/demo", { recursive: true });
execFileSync(
  "go",
  [
    "build",
    "-trimpath",
    "-buildvcs=false",
    "-ldflags=-s -w",
    "-o",
    "web/public/demo/engine.wasm",
    "./cmd/browser",
  ],
  {
    env: { ...process.env, GOOS: "js", GOARCH: "wasm", CGO_ENABLED: "0" },
    stdio: "inherit",
  },
);
const shim = readFileSync(join(root, "lib/wasm/wasm_exec.js"), "utf8");
writeFileSync(
  "web/public/demo/worker.js",
  shim +
    `
(async () => {
  const go = new Go();
  const response = await fetch("engine.wasm");
  if (!response.ok) throw Error("Engine unavailable");
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
  await go.run(instance);
})().catch(() => postMessage("error"));
`,
);
writeFileSync(
  "web/public/demo/LICENSE.txt",
  readFileSync(join(root, "LICENSE")),
);
