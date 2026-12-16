import { z } from "zod";

export const wkId = z.string().regex(/^[\p{L}\p{N}_:-][\p{L}\p{N}_.:-]{0,127}$/u);
const scoped = z.object({
  id: wkId,
  knowledge_base_id: wkId,
  tenant_id: z.union([z.string(), z.number().int()]).optional(),
});
const document = scoped.extend({
  title: z.string().nullish(),
  file_name: z.string().nullish(),
  file_type: z.string().nullish(),
  updated_at: z.string().nullish(),
  parse_status: z.string(),
  enable_status: z.string(),
  deleted_at: z.string().nullish(),
});
const block = scoped.extend({
  knowledge_id: wkId,
  chunk_index: z.number().int().nonnegative(),
  is_enabled: z.boolean(),
  content_revision: z.number().int().nonnegative().optional(),
  content: z.string().max(180000),
  start_at: z.number().int().nullish(),
  end_at: z.number().int().nullish(),
});
export type WkScope = { kb: string; tenant: string };
type Reply = { data: unknown; total?: number };

function check(item: z.infer<typeof scoped>, scope: WkScope) {
  if (
    item.knowledge_base_id !== scope.kb ||
    (scope.tenant && String(item.tenant_id) !== scope.tenant)
  )
    throw Error("SCOPE_DENIED");
}
export function documentInfo(raw: unknown, scope: WkScope, expected?: string) {
  const doc = document.parse(raw);
  check(doc, scope);
  if (expected && doc.id !== expected) throw Error("SCOPE_DENIED");
  const ready =
    doc.parse_status === "completed" && doc.enable_status === "enabled" && !doc.deleted_at;
  if (expected && !ready) throw Error("DOCUMENT_INACTIVE");
  return {
    id: doc.id,
    title: (doc.title?.trim() || doc.file_name?.trim() || "未命名文档").slice(0, 240),
    format: (doc.file_type || "").slice(0, 32),
    updatedAt: doc.updated_at ?? null,
    ready,
    status: doc.deleted_at
      ? "deleted"
      : doc.enable_status !== "enabled"
        ? "disabled"
        : doc.parse_status,
  };
}
export const wkPageSize = 10;
function unpack(reply: Reply, page: number) {
  const rows = z
    .array(z.unknown())
    .max(wkPageSize)
    .parse(reply.data ?? (reply.total === 0 ? [] : undefined));
  const total = z.number().int().nonnegative().parse(reply.total);
  if (rows.length > total) throw Error("BAD_CONTRACT");
  return { rows, meta: { total, page, more: rows.length > 0 && page * wkPageSize < total } };
}
export function documentPage(reply: Reply, scope: WkScope, page: number) {
  const { rows, meta } = unpack(reply, page);
  return { ...meta, items: rows.map((row) => documentInfo(row, scope)) };
}
export function chunkPage(reply: Reply, scope: WkScope, page: number, documentId: string,digest?:(text:string)=>string) {
  const { rows, meta } = unpack(reply, page);
  return {
    ...meta,
    items: rows.map((row) => {
      const x = block.parse(row);
      check(x, scope);
      if (x.knowledge_id !== documentId) throw Error("SCOPE_DENIED");
      return {
        id: x.id,
        index: x.chunk_index,
        revision: x.content_revision ?? 0,
        ready: x.is_enabled && !!x.content.trim(),
        length: x.is_enabled ? x.content.length : 0,
        digest:digest?.(x.is_enabled?x.content:""),
      };
    }),
  };
}
