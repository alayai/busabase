// Preloaded by the isolated QA server only. No request contents are recorded.
const fs = require("node:fs");
const path = require("node:path");
const file = path.resolve("../../.tmp/m93-memory.json");
let peak = 0;
setInterval(() => {
  const rss = process.memoryUsage.rss();
  if (rss <= peak) return;
  peak = rss;
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, peakRss: peak }));
}, 250).unref();
