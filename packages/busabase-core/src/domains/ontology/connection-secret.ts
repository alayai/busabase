import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export const connectionInput = z
  .object({
    kind: z.enum(["auto", "weknora"]),
    endpoint: z
      .url()
      .max(1000)
      .refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return (
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          (url.protocol === "https:" ||
            (url.protocol === "http:" &&
              ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
        );
      }, "远程地址需要 HTTPS，本机可使用 HTTP")
      .transform((value) => value.replace(/\/+$/, "")),
    scope: z.string().trim().min(1).max(128),
    tenant: z.string().trim().max(100).default(""),
    auth: z.enum(["api-key", "bearer"]),
    token: z
      .string()
      .trim()
      .min(1)
      .max(8192)
      .regex(/^[\x21-\x7e]+$/),
  })
  .strict();
export type ConnectionInput = z.infer<typeof connectionInput>;
export const catalogAccess = connectionInput.pick({ endpoint: true, auth: true, token: true });

// The local launcher keeps its random database secret outside Git. Derive a separate
// encryption key so database backups alone cannot reveal external credentials.
function encryptionKey() {
  const secret = process.env.ONTOLOGY_CONNECTION_KEY || process.env.ONTOLOGY_DB_SECRET;
  if (!secret)
    throw Object.assign(
      new Error("缺少连接加密密钥，请使用项目启动脚本或设置 ONTOLOGY_CONNECTION_KEY"),
      { code: "CONFIGURATION" },
    );
  return createHash("sha256").update("ontology.external.v1\0").update(secret).digest();
}
export function sealConnection(value: ConnectionInput, context: string) {
  return sealPayload(value,context);
}
export function sealPayload(value: unknown, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((x) => x.toString("base64")).join(".");
}
export function openConnection(value: string, context: string) {
  return connectionInput.parse(openPayload(value,context));
}
export function openPayload(value: string, context: string):unknown {
  const [iv, tag, data] = value.split(".").map((x) => Buffer.from(x, "base64"));
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8"));
}
