import { existsSync } from "node:fs";
const standalone =
  process.env.VERCEL === "1" || process.env.STANDALONE_DASHBOARD === "1";
const origin = process.env.NEXT_PUBLIC_API_ORIGIN;
if (
  origin &&
  (!origin.startsWith("https://") || new URL(origin).origin !== origin)
)
  throw Error("NEXT_PUBLIC_API_ORIGIN must be an HTTPS origin without a path");
export default {
  output: "export",
  basePath: standalone ? "" : "/console",
  trailingSlash: true,
  devIndicators: false,
  env: {
    NEXT_PUBLIC_RECORDED: String(standalone && !origin),
    NEXT_PUBLIC_BROWSER_DEMO: String(
      standalone && !origin && existsSync("public/demo/engine.wasm"),
    ),
  },
};
