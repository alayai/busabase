import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
if (!/^postgres(ql)?:$/.test(pg.protocol) || s3.protocol !== "s3:" || !s3.pathname.slice(1))
  throw Error("Expected PostgreSQL and RustFS");
const client = new S3Client({
  endpoint: (s3.searchParams.get("ssl") === "false" ? "http" : "https") + "://" + s3.host,
  forcePathStyle: true,
  region: s3.searchParams.get("region") || "us-east-1",
  credentials: {
    accessKeyId: decodeURIComponent(s3.username),
    secretAccessKey: decodeURIComponent(s3.password),
  },
});
const Bucket = s3.pathname.slice(1);
for (let i = 0; ; i++) {
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
    break;
  } catch (e) {
    if (e.$metadata?.httpStatusCode === 404) {
      await client.send(new CreateBucketCommand({ Bucket }));
      break;
    }
    if (i >= 15) throw e;
    await new Promise((done) => setTimeout(done, 1200));
  }
}
console.log("RustFS bucket ready");
client.destroy();
const sql = postgres(pg.href, { max: 1, onnotice: () => {} });
try {
  await migrate(drizzle(sql), { migrationsFolder: "apps/busabase/src/db/migrations" });
  console.log("PostgreSQL migration complete");
} finally {
  await sql.end();
}
