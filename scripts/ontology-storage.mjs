import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const url = new URL(process.env.STORAGE_URL);
assert.equal(url.host, "127.0.0.1:19000");
const client = new S3Client({
  endpoint: "http://" + url.host,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId: url.username, secretAccessKey: url.password },
});
const target = { Bucket: url.pathname.slice(1), Key: "checks/" + randomUUID() + "/分片 检查.bin" };
const body = randomBytes(5 * 1024 * 1024 + 1234);
const hash = (x) => createHash("sha256").update(x).digest("hex");
const start = async () => {
  const { UploadId } = await client.send(new CreateMultipartUploadCommand(target));
  return { ...target, UploadId };
};
const active = await start();
try {
  const parts = [];
  for (const [i, buf] of [body.subarray(0, -1234), body.subarray(-1234)].entries()) {
    const n = i + 1;
    const { ETag } = await client.send(
      new UploadPartCommand({ ...active, PartNumber: n, Body: buf }),
    );
    parts.push({ PartNumber: n, ETag });
  }
  await client.send(
    new CompleteMultipartUploadCommand({ ...active, MultipartUpload: { Parts: parts } }),
  );
  assert.equal((await client.send(new HeadObjectCommand(target))).ContentLength, body.length);
  const ranged = await client.send(new GetObjectCommand({ ...target, Range: "bytes=10-50" }));
  assert.ok(body.subarray(10, 51).equals(await ranged.Body.transformToByteArray()));
  const link = await getSignedUrl(client, new GetObjectCommand(target), { expiresIn: 60 });
  const reply = await fetch(link);
  assert.equal(reply.status, 200);
  assert.equal(hash(await reply.arrayBuffer().then((x) => Buffer.from(x))), hash(body));
  assert.equal((await fetch(link.split("?")[0])).ok, false);
  const tmp = await start();
  await client.send(new AbortMultipartUploadCommand(tmp));
  console.log(
    "PASS multipart, HEAD, range, signed GET, SHA-256, anonymous denial and abort",
    body.length,
  );
} finally {
  await client.send(new DeleteObjectCommand(target));
  await assert.rejects(
    client.send(new HeadObjectCommand(target)),
    (e) => e.$metadata?.httpStatusCode === 404,
  );
  console.log("PASS delete");
  client.destroy();
}
