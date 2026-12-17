import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

it.each([
  ["win32", undefined, "0", true, false],
  ["win32", undefined, "1", false, false],
  ["win32", "1", "1", undefined, undefined],
  ["linux", undefined, "0", undefined, undefined],
] as const)("selects the local cache policy for %s CI=%s desktop=%s", async (os, ci, desktop, dev, build) => {
  vi.spyOn(process, "platform", "get").mockReturnValue(os);
  vi.stubEnv("CI", ci);
  vi.stubEnv("BUSABASE_DESKTOP_DEV_SIDECAR", desktop);
  const { default: config } = await import("../next.config.mjs");
  if (!config.experimental) throw new Error("Missing experimental cache configuration");
  expect(config.distDir).toBe(desktop === "1" ? ".next-desktop" : ".next");
  expect(config.experimental.turbopackFileSystemCacheForDev).toBe(dev);
  expect(config.experimental.turbopackFileSystemCacheForBuild).toBe(build);
  expect(config.experimental.turbopackGc).toBe(build === false ? true : undefined);
});
