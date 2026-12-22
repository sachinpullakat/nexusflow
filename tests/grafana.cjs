const { chromium } = require("../.tools/node_modules/playwright");
const assert = require("node:assert/strict");
const config = require("../observability/dashboard.json");
(async () => {
  const browser = await chromium.launch(
    process.platform === "win32" ? { channel: "msedge" } : {},
  );
  try {
    const context = await browser.newContext({
      baseURL: "http://127.0.0.1:3000",
      viewport: { width: 1500, height: 1650 },
    });
    const login = await context.request.post("/login", {
      data: { user: "admin", password: process.env.GRAFANA_PASSWORD },
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    const queries = new Set();
    page.on("response", async (response) => {
      if (response.url().includes("/api/ds/query") && response.ok()) {
        const data = await response.json().catch(() => null);
        if (data?.results?.A?.frames?.some((f) => f.data.values?.[0]?.length)) {
          for (const q of response.request().postDataJSON().queries)
            queries.add(q.expr);
        }
      }
    });
    await page.goto("/d/nexusflow/nexusflow?from=now-1m&to=now&kiosk");
    for (const panel of config.panels) {
      await page
        .getByText(panel.title, { exact: true })
        .first()
        .scrollIntoViewIfNeeded({ timeout: 15000 });
    }
    const deadline = Date.now() + 20000;
    while (queries.size < config.panels.length && Date.now() < deadline)
      await page.waitForTimeout(300);
    console.log("Series:", queries.size);
    assert.equal(
      queries.size,
      config.panels.length,
      "queries with time-series data",
    );
    await page.screenshot({ path: "docs/grafana.png", fullPage: true });
    console.log("Grafana rendered all panels with data");
  } finally {
    await browser.close();
  }
})();
