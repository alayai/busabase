import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import {
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const net = "ont-rust-" + randomUUID().slice(0, 10);
const env = {
  ...process.env,
  RUSTFS_ACCESS_KEY: "qa" + randomUUID().slice(0, 8),
  RUSTFS_SECRET_KEY: randomUUID(),
};
const docker = (...a) =>
  execFileSync("docker", a, {
    env,
    windowsHide: true,
    encoding: "utf8",
    timeout: 90000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const clients = [],
  nodes = [];
const sha = (b) => createHash("sha256").update(b).digest("hex");
const Bucket = "qa-recovery";
const report = {
  start: new Date(),
  image: "rustfs/rustfs:1.0.5",
  topology: "4 containers x 1 disk on one Docker host",
  checks: [],
  hashes: {},
};
const note = (s) => {
  console.log(s);
  report.checks.push(s);
};
async function retry(work, tries = 30) {
  for (let i = 0; i < tries; i++) {
    try {
      return await work();
    } catch (e) {
      if (i === tries - 1) throw e;
      await wait(1500);
    }
  }
}
const put = async (client, i) => {
  const Key = "files/" + i,
    Body = randomBytes(i % 2 === 0 ? 1024 * 256 : 1024);
  await client.send(new PutObjectCommand({ Bucket, Key, Body }));
  report.hashes[Key] = sha(Body);
};
const check = async (client) => {
  for (const [Key, hash] of Object.entries(report.hashes)) {
    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
    assert.equal(sha(await Body.transformToByteArray()), hash);
  }
};
docker("network", "create", net);
try {
  for (let i = 1; i <= 4; i++) {
    const node = net + "-" + i,
      port = 19430 + i;
    docker(
      "create",
      "--name",
      node,
      "--network",
      net,
      "--network-alias",
      "fs" + i,
      "--hostname",
      "fs" + i,
      "-p",
      "127.0.0.1:" + port + ":9000",
      "-e",
      "RUSTFS_ACCESS_KEY",
      "-e",
      "RUSTFS_SECRET_KEY",
      "-e",
      "RUSTFS_CONSOLE_ENABLE=false",
      "-e",
      "RUSTFS_VOLUMES=http://fs{1...4}:9000/data",
      "-e",
      "RUSTFS_OBS_LOG_DIRECTORY=",
      "--mount",
      "type=volume,destination=/data",
      "rustfs/rustfs:1.0.5",
    );
    nodes.push(node);
    clients.push(
      new S3Client({
        region: "us-east-1",
        endpoint: "http://127.0.0.1:" + port,
        forcePathStyle: true,
        maxAttempts: 1,
        credentials: { accessKeyId: env.RUSTFS_ACCESS_KEY, secretAccessKey: env.RUSTFS_SECRET_KEY },
      }),
    );
  }
  docker("start", ...nodes);
  await retry(() => clients[0].send(new CreateBucketCommand({ Bucket })), 16);
  for (let i = 0; i < 8; i++) await put(clients[i % 4], i);
  await check(clients[3]);
  note("PASS initial cross-node reads and writes");
  const url = await getSignedUrl(clients[0], new GetObjectCommand({ Bucket, Key: "files/0" }), {
    expiresIn: 3,
  });
  assert.ok((await fetch(url)).ok);
  assert.ok(!(await fetch(url.split("?")[0])).ok);
  await wait(4500);
  assert.ok(!(await fetch(url)).ok);
  note("PASS anonymous denial, signed read then expiry");
  docker("stop", "-t", "3", nodes[3]);
  await wait(3500);
  await check(clients[0]);
  for (let i = 8; i < 20; i++) await put(clients[i % 3], i);
  await check(clients[1]);
  note("PASS one node stopped, 8 existing objects verified, 12 new writes and 20 reads");
  docker("start", nodes[3]);
  await retry(() => check(clients[3]));
  for (const client of clients) await check(client);
  note("PASS restarted node, 20/20 SHA-256 verified on four endpoints");
  report.end = new Date();
  mkdirSync(".tmp/evidence/release", { recursive: true });
  writeFileSync(".tmp/evidence/release/cluster.json", JSON.stringify(report, null, 2));
} catch (e) {
  for (const node of nodes.slice(0, 1)) {
    try {
      const logs = execFileSync("docker", ["logs", "--tail", "25", node], {
        encoding: "utf8",
        windowsHide: true,
      });
      console.log(
        logs.replaceAll(env.RUSTFS_SECRET_KEY, "***").replaceAll(env.RUSTFS_ACCESS_KEY, "***"),
      );
    } catch {}
  }
  throw e;
} finally {
  for (const c of clients) c.destroy();
  for (const n of nodes) docker("rm", "-fv", n);
  docker("network", "rm", net);
}
