import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { performance } from "node:perf_hooks";

const config = JSON.parse(readFileSync("vercel.json", "utf8"));
assert.equal(config.outputDirectory, "web/out");
assert.equal(config.buildCommand, "bash scripts/build-vercel.sh");
const read = (path) => readFileSync(config.outputDirectory + "/" + path);
assert.match(read("index.html").toString(), /Run live in browser/);
const wasm = read("demo/engine.wasm");
assert(WebAssembly.validate(wasm));
assert(read("demo/LICENSE.txt").length > 0);

// Run the exported worker with the exported bytes before Vercel can promote it.
const timeout = setTimeout(() => {
  throw Error("No successful browser execution within 25 seconds");
}, 25000);
runInNewContext(read("demo/worker.js").toString(), {
  crypto: webcrypto, performance, TextEncoder, TextDecoder, console,
  setTimeout, clearTimeout, WebAssembly,
  fetch: async (path) => {
    assert.equal(path, "engine.wasm");
    return new Response(wasm);
  },
  postMessage: (message) => {
    assert.notEqual(message, "error");
    const run = JSON.parse(message);
    if (run.State === "RUNNING") return;
    assert.equal(run.State, "SUCCEEDED");
    assert.equal(run.Slots.reserve.Attempt, 2);
    assert.equal(run.Slots.sync.Attempt, 2);
    clearTimeout(timeout);
    console.log("Export verified: homepage, lease recovery and retry passed");
  },
});
