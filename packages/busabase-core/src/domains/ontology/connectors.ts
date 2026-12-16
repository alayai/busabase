import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getContextSpaceId } from "../../context";
import { getDb } from "../../db";
import { busabaseNodes as nodes } from "../../db/schema";
import { assertNodeVisible } from "../../logic/node-acl";
import { getDoc } from "../doc/handlers";
import {
  type Evidence,
  type Segment,
  type SourceConfig,
  sourceInput,
  type Template,
} from "./knowledge";
import { canonical } from "./model";
import type { ontSources } from "./schema";
import {chunkPage,documentInfo,documentPage,wkId,wkPageSize} from "./weknora-browser";
import { openConnection, type ConnectionInput } from "./connection-secret";

export const hash = (value: unknown) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : canonical(value))
    .digest("hex");
export type SourceRow = typeof ontSources.$inferSelect;
export class SourceError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
export const unavailable = (code: string): never => {
  throw new SourceError(code);
};
export const message = (e: unknown) => (e instanceof SourceError ? e.code : "SOURCE_UNAVAILABLE");
const identifier=z.string().regex(/^[\p{L}_][\p{L}\p{N}_]*$/u).max(63);
const definitionId=z.string().regex(/^[a-z][a-z0-9_-]{0,60}$/);
export const queryTable=z.strictObject({
  model:z.string().min(1).max(150),
  schema:identifier,table:identifier,concept:definitionId,
  fields:z.record(definitionId,identifier),
  links:z.record(definitionId,z.array(identifier).min(1).max(8)).default({}),
  where:z.array(z.strictObject({column:identifier,equals:z.string().max(250)})).max(8).default([]),
});
const profile = z
  .object({
    id: z.string().regex(/^[a-z0-9_-]{1,60}$/i),
    spaces: z.array(z.string().regex(/^team-[a-z0-9-]{1,48}$/)).min(1).max(100).optional(),
    kind: z.enum(["weknora", "auto", "postgres"]),
    endpoint: z.string().optional(),
    credentialRef: z.string().regex(/^ONTOLOGY_SOURCE_[A-Z0-9_]+$/),
    scopes: z.array(z.string().min(1).max(128)).min(1).max(50),
    tenant: z.string().max(100).default(""),
    auth: z.enum(["api-key", "bearer"]).optional(),
    timeout: z.number().int().min(500).max(30000).default(7000),
    queryTables:z.array(queryTable).min(1).max(40).optional(),
  })
  .strict();
export type Profile = z.infer<typeof profile>;
type ResolvedProfile = Profile & { token?: string };
const directProfiles = new WeakMap<SourceConfig, ResolvedProfile>();
export function directSource(value: ConnectionInput) {
  const { kind, endpoint, scope, auth, tenant, token } = value;
  const id = "ui-" + hash([kind, endpoint, scope, tenant, auth]).slice(0, 40);
  const config =
    kind === "auto"
      ? ({ kind, profile: id, database: scope } as const)
      : ({ kind, profile: id, kb: scope } as const);
  directProfiles.set(config, {
    id,
    kind,
    endpoint,
    scopes: [scope],
    credentialRef: id,
    tenant,
    auth,
    token,
    timeout: 7000,
  });
  return config;
}
export function profiles() {
  const config = process.env.ONTOLOGY_CONNECTIONS;
  if (!config) return [];
  try {
    const all = z.array(profile).max(20).parse(JSON.parse(config));
    const rows = process.env.ONTOLOGY_TEAM === "1"
      ? all.filter((row) => row.spaces?.includes(getContextSpaceId()))
      : all.filter((row) => !row.spaces);
    if (new Set(rows.map((x) => x.id)).size !== rows.length) unavailable("BAD_CONFIGURATION");
    // A connection registered in another space must also fail on re-read by
    // workers and existing sources, even after it disappears from the UI.
    return rows;
  } catch {
    return unavailable("BAD_CONFIGURATION");
  }
}
export function registry() {
  return profiles().map(({ id, kind, scopes, credentialRef }) => ({
    id,
    kind,
    scopes,
    configured: !!process.env[credentialRef],
  }));
}
export function resolveProfile(c: Exclude<SourceConfig, { kind: "doc" }>): ResolvedProfile {
  const direct = directProfiles.get(c);
  if (direct) return direct;
  const scope = c.kind === "weknora" ? c.kb : c.kind === "auto" ? c.database : c.schema;
  const p = profiles().find(
    (x) => x.id === c.profile && x.kind === c.kind && x.scopes.includes(scope),
  );
  if (!p || !process.env[p.credentialRef]) return unavailable("SCOPE_DENIED");
  return p;
}
export function signature(c: SourceConfig) {
  if (c.kind === "doc") return hash(c);
  const p = resolveProfile(c);
  const identity = c.kind === "postgres" ? new URL(process.env[p.credentialRef]!) : null;
  return hash([
    c,
    p.tenant,
    p.credentialRef,
    p.endpoint,
    identity?.host,
    identity?.pathname,
    identity?.username,
  ]);
}
export function configured(s: SourceRow) {
  if (s.space !== getContextSpaceId()) return unavailable("SCOPE_DENIED");
  if (s.disabled) return unavailable("SOURCE_DISABLED");
  let c = sourceInput.parse(s.config);
  if (typeof s.config.sealed === "string") {
    if (process.env.ONTOLOGY_TEAM === "1") return unavailable("SCOPE_DENIED");
    try {
      const saved = directSource(
        openConnection(s.config.sealed, JSON.stringify([s.space, s.modelId, s.id])),
      );
      if (hash(saved) !== hash(c)) return unavailable("SCOPE_DENIED");
      c = saved;
    } catch {
      return unavailable("SCOPE_DENIED");
    }
  }
  if (signature(c) !== s.config.signature) return unavailable("SCOPE_DENIED");
  return c;
}
const safeId = wkId;
const enc = (x: string) => encodeURIComponent(safeId.parse(x));
async function http(p: ResolvedProfile, path: string, body?: object) {
  const key = p.token ?? process.env[p.credentialRef];
  if (!p.endpoint || !key) return unavailable("SCOPE_DENIED");
  const u = new URL(p.endpoint);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    )
  )
    return unavailable("BAD_CONFIGURATION");
  u.pathname = u.pathname.replace(/\/$/, "") + path.split("?")[0];
  u.search = path.split("?")[1] ?? "";
  try {
    const r = await fetch(u, {
      redirect: "error",
      cache: "no-store",
      method: body ? "POST" : "GET",
      headers: {
        ...(p.auth === "bearer" ? { Authorization: "Bearer " + key } : { "X-API-Key": key }),
        ...(p.kind === "weknora" && p.tenant ? { "X-Tenant-ID": p.tenant } : {}),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(p.timeout),
    });
    if (!r.ok) {
      await r.body?.cancel();
      if (p.kind === "auto" && r.status === 422) return unavailable("AUTO_SCOPE_INVALID");
      return unavailable(
        [401, 403, 404].includes(r.status)
          ? "SCOPE_DENIED"
          : r.status === 409
            ? "GRAPH_DISABLED"
            : r.status === 503
              ? "SERVICE_UNAVAILABLE"
              : "HTTP_" + r.status,
      );
    }
    const reader = r.body?.getReader();
    if (!reader) return unavailable("BAD_CONTRACT");
    let total = 0;
    const buffers: Uint8Array[] = [];
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > 2_000_000) {
        await reader.cancel();
        return unavailable("TOO_LARGE");
      }
      buffers.push(chunk.value);
    }
    return Buffer.concat(buffers).toString("utf8");
  } catch (e) {
    if (e instanceof SourceError) throw e;
    return unavailable("SOURCE_UNAVAILABLE");
  }
}
const databaseList = z.object({
  data: z.array(
    z.object({
      id: z.string().trim().min(1).max(128),
      name: z.string().trim().min(1).max(256),
    }),
  ),
});
export async function autoDatabases(p: ResolvedProfile) {
  if (p.kind !== "auto") return unavailable("BAD_SOURCE");
  const text = await http(p, "/api/datasources/dbs");
  try {
    const { data } = databaseList.parse(JSON.parse(text));
    return data
      .filter((db) => p.token || p.scopes.includes(db.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return unavailable("BAD_CONTRACT");
  }
}
export function autoProfile(id: string) {
  const p = profiles().find((x) => x.kind === "auto" && x.id === id);
  if (!p) return unavailable("SCOPE_DENIED");
  return p;
}
export async function remoteModel(c: Extract<SourceConfig, { kind: "auto" }>) {
  const p = resolveProfile(c);
  if (!c.database.trim()) return unavailable("SCOPE_DENIED");
  const status = await http(p, "/api/semantic-compilation/status");
  let state: Record<string, unknown>;
  try {
    state = JSON.parse(status);
  } catch {
    return unavailable("BAD_CONTRACT");
  }
  if (!state || typeof state.running !== "boolean" || typeof state.calculated !== "boolean")
    return unavailable("BAD_CONTRACT");
  if (state.running === true || state.in_progress === true || state.status === "running")
    return unavailable("COMPILING");
  return http(p, "/api/model/export", { databases: [c.database], format: "auto_ontology" });
}
async function wk(c: Extract<SourceConfig, { kind: "weknora" }>, path: string, body?: object) {
  const response = await http(resolveProfile(c), "/api/v1" + path, body);
  try {
    return z
      .object({ success: z.literal(true), data: z.unknown(), total: z.number().optional() })
      .parse(JSON.parse(response));
  } catch {
    return unavailable("BAD_CONTRACT");
  }
}
const ref = z.object({ id: safeId, knowledge_id: safeId });
const graph = z.object({
  knowledge_base_id: safeId,
  entities: z.array(z.object({ id: safeId, name: z.string(), knowledge_id: safeId })),
  relationships: z.array(
    z.object({
      source_id: safeId,
      target_id: safeId,
      type: z.string(),
      source_chunk_ids: z.array(safeId),
    }),
  ),
  source_chunks: z.array(ref.extend({ content_truncated: z.boolean().optional() })),
  meta: z.object({ truncated: z.boolean() }),
});
const chunk = ref.extend({
  knowledge_base_id: safeId,
  content: z.string().min(1).max(180000),
  is_enabled: z.boolean().optional(),
  tenant_id: z.union([z.string(), z.number()]).optional(),
  start_at: z.number().optional(),
  content_revision: z.number().optional(),
});
type We = Extract<SourceConfig, { kind: "weknora" }>;
const wkScope=(c:We)=>({kb:c.kb,tenant:resolveProfile(c).tenant});
function parseWk<T>(fn:()=>T):T{
  try{return fn()}catch(e){
    return unavailable(e instanceof Error&&["SCOPE_DENIED","DOCUMENT_INACTIVE"].includes(e.message)?e.message:"BAD_CONTRACT");
  }
}
export async function checkWkDocument(c:We,id:string){
  const response=await wk(c,"/knowledge/"+enc(id));
  return parseWk(()=>documentInfo(response.data,wkScope(c),id));
}
export async function browseWk(c:We,page:number,keyword:string,document?:string,sync=false){
  const params=new URLSearchParams({page:String(page),page_size:String(wkPageSize)});
  if(document){
    const info=await checkWkDocument(c,document);
    const reply=await wk(c,"/chunks/"+enc(document)+"?"+params);
    return {...parseWk(()=>chunkPage(reply,wkScope(c),page,document,sync?hash:undefined)),document:info};
  }
  params.set("sort_by","updated_at");
  params.set("sort_order","desc");
  if(keyword)params.set("keyword",keyword);
  const reply=await wk(c,"/knowledge-bases/"+enc(c.kb)+"/knowledge?"+params);
  return parseWk(()=>documentPage(reply,wkScope(c),page));
}
export async function readSegment(
  s: SourceRow,
  locator: { document: string; chunk: string },
): Promise<Segment> {
  const c = configured(s);
  if (c.kind === "doc") {
    if (c.doc !== locator.document || locator.chunk !== c.doc) return unavailable("SCOPE_DENIED");
    const db = await getDb();
    await assertNodeVisible(c.doc);
    const [n] = await db
      .select({ id: nodes.id })
      .from(nodes)
      .where(
        and(
          eq(nodes.spaceId, getContextSpaceId()),
          eq(nodes.id, c.doc),
          eq(nodes.type, "doc"),
          isNull(nodes.archivedAt),
          isNull(nodes.deletedAt),
        ),
      );
    if (!n) return unavailable("SCOPE_DENIED");
    const doc = await getDoc(n.id);
    if (doc.node.id !== c.doc || !doc.body || doc.body.length > 180000)
      return unavailable("BAD_DOCUMENT");
    return {
      ...locator,
      text: doc.body,
      method: "doc",
      truncated: false,
      revision: hash(doc.body),
    };
  }
  if (c.kind !== "weknora") return unavailable("BAD_SOURCE");
  return readWkSegment(c, locator);
}
async function readWkSegment(c: We, locator: { document: string; chunk: string }): Promise<Segment> {
  await checkWkDocument(c,locator.document);
  const data = chunk.safeParse((await wk(c, "/chunks/by-id/" + enc(locator.chunk))).data);
  if (!data.success) return unavailable("BAD_CONTRACT");
  const x = data.data,
    tenant = resolveProfile(c).tenant;
  if (
    x.knowledge_base_id !== c.kb ||
    x.knowledge_id !== locator.document ||
    x.id !== locator.chunk ||
    x.is_enabled !== true ||
    (tenant && tenant !== String(x.tenant_id))
  )
    return unavailable("SCOPE_DENIED");
  return {
    ...locator,
    offset: x.start_at,
    text: x.content,
    method: "chunk",
    truncated: false,
    revision: String(x.content_revision ?? 0),
  };
}
// Probe with the proposed credential only. Do not replace the saved credential
// if a required endpoint rejects it, or if the returned tenant/KB is different.
export async function verifyKnowledgeAccess(c: We) {
  await probeKnowledge(c);
  // A disabled first page is common during re-indexing. This is an
  // interactive probe, so bound the work instead of scanning the whole KB.
  const deadline = Date.now() + 15000;
  let pages = 12;
  const available = () => pages-- > 0 && Date.now() < deadline;
  for (let page = 1; available(); page++) {
    const docs = await browseWk(c, page, "");
    for (const doc of docs.items) {
      if (!doc.ready) continue;
      for (let part = 1; available(); part++) {
        const chunks = await browseWk(c, part, "", doc.id);
        const chunk = chunks.items.find((item) => item.ready);
        if (chunk) {
          await readWkSegment(c, { document: doc.id, chunk: chunk.id });
          return true;
        }
        if (!chunks.more) break;
      }
    }
    if (!docs.more) break;
  }
  return false;
}

export async function probeKnowledge(c: We) {
  const data = z
    .object({
      id: safeId,
      tenant_id: z.union([z.string(), z.number()]).optional(),
      indexing_strategy: z.object({ graph_enabled: z.boolean().optional() }).optional(),
    })
    .safeParse((await wk(c, "/knowledge-bases/" + enc(c.kb))).data);
  if (!data.success) return unavailable("BAD_CONTRACT");
  const p = resolveProfile(c);
  if (data.data.id !== c.kb || (p.tenant && p.tenant !== String(data.data.tenant_id)))
    return unavailable("SCOPE_DENIED");
  return data.data.indexing_strategy?.graph_enabled;
}
export async function locate(s: SourceRow, t: Template, guard: () => Promise<void>) {
  const c = configured(s);
  type Target = {
    document: string;
    chunk: string;
    method: string;
    truncated: boolean;
    hints?: Segment["hints"];
  };
  const targets: Target[] = [];
  const warnings: string[] = [];
  if (c.kind === "doc")
    return {
      targets: [{ document: c.doc, chunk: c.doc, method: "doc", truncated: false }] as Target[],
      warnings,
    };
  if (c.kind !== "weknora") return unavailable("BAD_SOURCE");
  const root = "/knowledge-bases/" + enc(c.kb);
  await guard();
  await probeKnowledge(c);
  if (t.documents.length) {
    for (const doc of new Set(t.documents)) {
      await guard();
      await checkWkDocument(c,doc);
      for (let page = 1; page <= 10; page++) {
        await guard();
        const reply = await wk(c, "/chunks/" + enc(doc) + "?page=" + page + "&page_size=20");
        const items = z.array(ref.extend({ knowledge_base_id: safeId })).safeParse(reply.data);
        if (!items.success) return unavailable("BAD_CONTRACT");
        for (const x of items.data) {
          if (x.knowledge_base_id !== c.kb || x.knowledge_id !== doc)
            return unavailable("SCOPE_DENIED");
          targets.push({ document: doc, chunk: x.id, method: "document", truncated: false });
        }
        if (targets.length >= 40 || page === 10) {
          warnings.push("TRUNCATED");
          break;
        }
        if (!items.data.length || page * 20 >= (reply.total ?? Infinity) || items.data.length < 20)
          break;
      }
      if (targets.length >= 40) break;
    }
  } else {
    if (!t.query) return unavailable("QUERY_REQUIRED");
    try {
      await guard();
      const result = graph.safeParse(
        (
          await wk(c, root + "/graph-search", {
            query: t.query,
            max_nodes: 40,
            max_relations: 80,
            max_source_chunks: 20,
          })
        ).data,
      );
      if (!result.success) return unavailable("BAD_CONTRACT");
      const g = result.data;
      if (g.knowledge_base_id !== c.kb) return unavailable("SCOPE_DENIED");
      if (g.meta.truncated) warnings.push("TRUNCATED");
      for (const x of g.source_chunks) {
        const hints = g.relationships
          .filter((r) => r.source_chunk_ids.includes(x.id))
          .flatMap((r) => {
            const from = g.entities.find(
                (v) => v.id === r.source_id && v.knowledge_id === x.knowledge_id,
              ),
              to = g.entities.find(
                (v) => v.id === r.target_id && v.knowledge_id === x.knowledge_id,
              );
            return from && to ? [{ from: from.name, to: to.name, verb: r.type }] : [];
          });
        targets.push({
          document: x.knowledge_id,
          chunk: x.id,
          method: "graph",
          truncated: !!x.content_truncated || g.meta.truncated,
          hints,
        });
      }
      if (!targets.length) warnings.push("NO_GRAPH_HITS");
    } catch (e) {
      if (
        !(e instanceof SourceError) ||
        !["GRAPH_DISABLED", "SERVICE_UNAVAILABLE"].includes(e.code)
      )
        throw e;
      warnings.push(e.code);
    }
    if (!targets.length) {
      await guard();
      await probeKnowledge(c);
      const data = z
        .array(ref)
        .safeParse(
          (await wk(c, root + "/hybrid-search", { query_text: t.query, match_count: 10 })).data,
        );
      if (!data.success) return unavailable("BAD_CONTRACT");
      for (const x of data.data)
        targets.push({ document: x.knowledge_id, chunk: x.id, method: "hybrid", truncated: false });
    }
  }
  return {
    targets: [...new Map(targets.map((x) => [x.chunk, x])).values()].slice(0, 40),
    warnings,
  };
}
export function evidenceText(part: Segment, e: Evidence) {
  if (
    hash(part.text) !== e.hash ||
    part.revision !== e.revision ||
    e.end > part.text.length ||
    e.start < 0 ||
    e.start >= e.end
  )
    return unavailable("EVIDENCE_CHANGED");
  return part.text.slice(e.start, e.end);
}
export async function verifyEvidence(s: SourceRow, e: Evidence) {
  return evidenceText(await readSegment(s, e), e);
}
