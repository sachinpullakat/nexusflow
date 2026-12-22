const { chromium } = require("../.tools/node_modules/playwright");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
(async () => {
  const local = !process.argv[2];
  const server =
    local &&
    spawn(
      "python",
      [
        "-m",
        "http.server",
        "18422",
        "--bind",
        "127.0.0.1",
        "--directory",
        "web/out",
      ],
      { windowsHide: true },
    );
  let browser;
  try {
    if (local) {
      for (let i = 0; i < 100; i++) {
        if (await fetch("http://127.0.0.1:18422").catch(() => null)) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    browser = await chromium.launch(
      process.platform === "win32" ? { channel: "msedge" } : {},
    );
    const page = await browser.newPage();
    let calls = 0;
    page.context().on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith("/v1/")) calls++;
    });
    page.setDefaultTimeout(12000);
    const response = await page.goto(
      process.argv[2] || "http://127.0.0.1:18422",
    );
    assert.equal(response.status(), 200);
    await page.getByText("Recorded demo · Read only").waitFor();
    await page.locator(".react-flow__node").filter({ hasText: "sync" }).click();
    await page.getByText("sync · 2 attempts").waitFor();
    assert.equal(await page.locator("input,textarea").count(), 0);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Run live in browser");
    await page.getByText("Browser run · RUNNING").waitFor();
    await page.getByText("reserve · 1 attempt", { exact: true }).waitFor();
    await page.getByText("Browser run · SUCCEEDED").waitFor({ timeout: 22000 });
    await page.getByText("reserve · 2 attempts").waitFor();
    await page
      .getByText(/lease expired/)
      .first()
      .waitFor();
    await page.locator(".react-flow__node").filter({ hasText: "sync" }).click();
    await page.getByText("sync · 2 attempts").waitFor();
    await page
      .getByText(/transient failure/)
      .first()
      .waitFor();
    assert.equal(await page.locator(".react-flow__node .SUCCEEDED").count(), 4);
    await page.setViewportSize({ width: 390, height: 844 });
    await click("Run again");
    await page.getByText("Browser run · RUNNING").waitFor();
    await click("Stop and view recording");
    await page.getByText("Recorded demo · Read only").waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(calls, 0);
    console.log(
      "Lease recovery, retry, four successes, mobile stop, recording and zero API calls passed",
    );
  } finally {
    await browser?.close();
    if (server) server.kill();
  }
})();
