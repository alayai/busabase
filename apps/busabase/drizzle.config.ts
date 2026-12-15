import { defineConfig } from "drizzle-kit";
import { parseDrizzleDbConfig } from "openlib/db";

const url = process.env.PG_DATABASE_URL;
if (!url || !/^postgres(ql)?:\/\//.test(url)) throw new Error("PostgreSQL URL required");
const { dbCredentials, ...driverConfig } = parseDrizzleDbConfig(url);

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  ...driverConfig,
  dbCredentials,
});
