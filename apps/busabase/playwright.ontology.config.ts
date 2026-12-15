import { defineConfig } from "@playwright/test";
import upstream from "./playwright.config";
export default defineConfig({
  ...upstream,
  webServer: undefined,
  workers: 2,
  retries: 1,
  outputDir: "../../.tmp/pw-ontology",
  reporter: [["list"], ["json", { outputFile: "../../.tmp/upstream-results.json" }]],
  use: {
    ...upstream.use,
    baseURL: "http://127.0.0.1:15431",
    channel: "msedge",
    trace: "off",
    video: "off",
  },
});
