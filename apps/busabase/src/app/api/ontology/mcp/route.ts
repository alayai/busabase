import { timingSafeEqual } from "node:crypto";
import { runWithLocalContext } from "busabase-core/context";
import { intentSchema } from "busabase-core/ontology/query";
import { auditDenial, queryRequest } from "busabase-core/ontology/query-service";
import { member, teamMode, teamRequest } from "busabase-core/ontology/team";
import { z } from "zod";
import { resolveRelayPermissionContext } from "~/lib/relay-permission";

export const runtime = "nodejs";
const model = z.string().min(1).max(150);
const args = z
  .object({ id: model, question: z.string().max(500).optional(), intent: intentSchema.optional() })
  .strict();
const schemas = {
  search_terms: z.object({ id: model, query: z.string().max(100).default("") }).strict(),
  describe_concept: z.object({ id: model, term: model }).strict(),
  expand_graph: z
    .object({
      id: model,
      root: model,
      path: model.optional(),
      offset: z.number().int().min(0).optional(),
    })
    .strict(),
  check_answerable: args,
  run_metric: args,
  get_evidence: z
    .object({ id: model, candidate: model.optional(), root: model.optional() })
    .strict(),
};
const descriptions = {
  search_terms: "查找当前发布的对象、关系、指标和路径",
  describe_concept: "按术语标识查看定义",
  expand_graph: "查询实例直接边或已发布两跳路径",
  check_answerable: "校验问题并生成只读计划",
  run_metric: "执行指标或混合问答",
  get_evidence: "回查当前可见的已批准事实原文",
};
type Tool = keyof typeof schemas;
const tools = Object.entries(schemas).map(([name, schema]) => ({
  name,
  description: descriptions[name as Tool],
  inputSchema: z.toJSONSchema(schema, { target: "draft-7", io: "input" }),
  annotations: { readOnlyHint: true, destructiveHint: false },
}));
export async function POST(request: Request) {
  const h = request.headers,
    host = h.get("host") ?? "",
    token = process.env.ONTOLOGY_MCP_TOKEN,
    auth = h.get("authorization") ?? "";
  const allowed = (process.env.ONTOLOGY_MCP_MODELS ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (
    (!teamMode() && process.env.ONTOLOGY_LOCAL !== "1") ||
    !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
    h.get("origin") ||
    (h.has("x-forwarded-host") && h.get("x-forwarded-host") !== host) ||
    resolveRelayPermissionContext(h).permissionLevel ||
    !token ||
    token.length < 32 ||
    !allowed.length
  )
    return new Response(null, { status: 403 });
  const key = Buffer.from("Bearer " + token),
    actual = Buffer.from(auth);
  if (actual.length !== key.length || !timingSafeEqual(key, actual))
    return new Response(null, { status: 401 });
  if (Number(h.get("content-length")) > 32768) return new Response(null, { status: 413 });
  const parsed = z
    .object({
      jsonrpc: z.literal("2.0"),
      id: z.union([z.number(), z.string()]).optional(),
      method: z.string(),
      params: z.record(z.string(), z.unknown()).optional(),
    })
    .safeParse(await request.json().catch(() => null));
  const send = (payload: object) =>
    Response.json(
      { jsonrpc: "2.0", id: parsed.success ? (parsed.data.id ?? null) : null, ...payload },
      { headers: { "Cache-Control": "no-store" } },
    );
  if (!parsed.success) return send({ error: { code: -32600, message: "Invalid Request" } });
  const { method, params } = parsed.data;
  if (method === "initialize")
    return send({
      result: {
        protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(
          String(params?.protocolVersion),
        )
          ? params?.protocolVersion
          : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "new-ontology", version: "0.6.0" },
      },
    });
  if (method === "ping") return send({ result: {} });
  if (method === "notifications/initialized") return new Response(null, { status: 202 });
  if (method === "tools/list") return send({ result: { tools } });
  return runWithLocalContext({}, async () => {
    const denied = async () =>
      send({
        error: { code: -32602, message: "只读操作不可用", data: { trace: await auditDenial() } },
      });
    if (
      method !== "tools/call" ||
      typeof params?.name !== "string" ||
      !Object.hasOwn(schemas, params.name)
    )
      return denied();
    const name = params.name as Tool;
    const args = schemas[name].safeParse(params.arguments);
    if (!args.success || !allowed.includes(args.data.id)) return denied();
    const a = args.data;
    const read = async (p: object) => {
      const body = { ...p, id: a.id };
      const work = () => queryRequest(body, "mcp", request.signal);
      if (!teamMode()) return work();
      const principal = await member(
        process.env.ONTOLOGY_MCP_SUBJECT ?? "",
        process.env.ONTOLOGY_MCP_SPACE ?? "",
      );
      return teamRequest(principal, body, work, true);
    };
    try {
      let value: unknown;
      if ("query" in a) {
        const catalog = (await read({ action: "query-catalog" })) as {
          terms: { label: string; aliases: string }[];
        };
        value = catalog.terms.filter((x) =>
          (x.label + " " + x.aliases).toLowerCase().includes(a.query.toLowerCase()),
        );
      } else if ("term" in a) value = await read({ action: "query-ask", intent: { term: a.term } });
      else if (name === "get_evidence" || name === "expand_graph") {
        const { id: _, ...intent } = a;
        value = await read({
          action: "query-ask",
          intent: { ...intent, evidence: name === "get_evidence" },
        });
      } else
        value = await read({ ...a, action: name === "run_metric" ? "query-ask" : "query-plan" });
      return send({ result: { content: [{ type: "text", text: JSON.stringify(value) }] } });
    } catch {
      return denied();
    }
  });
}
