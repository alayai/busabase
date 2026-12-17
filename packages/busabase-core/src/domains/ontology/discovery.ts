import { createHash } from "node:crypto";
import { isAlias, parseDocument, stringify, visit } from "yaml";
import { z } from "zod";
import {
  type Concept,
  canonical,
  type Model,
  modelSchema,
  normalize,
  type Prop,
  type Relation,
  validate,
} from "./model";

export type FieldStat = {
  name: string;
  total: number;
  nulls: number;
  distinct: number;
  duplicates: number;
  sensitive: boolean;
  range?: string;
  format?: string;
};
export type JoinStat = {
  from: string;
  to: string;
  via: string;
  keys: string;
  total: number;
  nonNull: number;
  matched: number;
  orphans: number;
  duplicateTargets: number;
  coverage: number;
  verified: boolean;
  bridge: boolean;
  id: string;
};
export type ModelEvidence = {
  source: string;
  document: string;
  chunk: string;
  revision: string;
  digest: string;
  start: number;
  end: number;
  truncated: boolean;
};
export type EvidenceMatch = {
  semantic?: boolean;
  index: number;
  start: number;
  end: number;
  polarity: "positive" | "negative" | "uncertain";
};
export type SuggestionBasis = {
  confidence?:{score:number;reasons:string[]};
  related?:string[];
  id: string;
  label: string;
  rules?: { label: string; match: EvidenceMatch; status: "supported" | "conflict" }[];
  dependencies?: {label:string;column:string}[];
  column?: string;
  matches: EvidenceMatch[];
  conflict?: string;
};
export type Generation = {
  analysis?:{input:string;output:string;matches:number;notes:string[]};
  feedback?:{label:string;field:string;proposed:string;current:string}[];
  offered?:number;
  provider: "Ollama"|"OpenAI-compatible";
  catalogs?:{source:string;digest:string;kind:"auto"|"postgres"}[];
  corrections?:string[];
  model: string;
  inputHash: string;
  outputHash: string;
  catalog?: { source: string; digest: string; kind?:"auto"|"base"|"postgres" };
  evidence?: ModelEvidence;
  documents?: ModelEvidence[];
  basis?: SuggestionBasis[];
  applied?: { actor: string; paths: string[]; revision: number; acknowledged?: string[];reason?:string };
};
export type Proposal = {
  adjustments?:{
    actor:string;revision:number;job:string;fingerprint:string;evidence:ModelEvidence;
    fields:{path:string;before:string;after:string;start:number;end:number}[];
  }[];
  ai?: Generation;
  dataDigest?: string;
  model: Model;
  bases?: string[];
  format: string;
  loss: string[];
  profiles: { table: string; identity: string[]; fields: FieldStat[]; bridge: boolean }[];
  links: JoinStat[];
  origin?: string;
  blocked?: boolean;
  sourceMap?: Record<string, string>;
};
export const hashId = (...x: string[]) =>
  "d" + createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 24);
export const baseProp = (id: string, label: string, kind: Prop["kind"], key = false): Prop => ({
  id,
  label,
  kind,
  key,
  required: key,
  unique: false,
  unit: "",
  choices: [],
  initial: "",
});
export const baseConcept = (id: string, label: string): Concept => ({
  id,
  label,
  description: "",
  aliases: "",
  parent: "",
  abstract: false,
  base: "",
  mapping: {},
  strict: false,
  props: [],
});
export const edge = (
  id: string,
  from: string,
  to: string,
  label: string,
  inverse: string,
): Relation => ({
  id,
  from,
  to,
  label,
  inverse,
  min: 0,
  many: false,
  self: false,
  oneToOne: false,
});
export const kindFor = (t: string): Prop["kind"] =>
  /^(int|float|smallint|bigint|double|numeric|decimal|real|number)/i.test(t)
    ? "number"
    : /^bool/i.test(t)
      ? "checkbox"
      : /^date$/i.test(t)
        ? "date"
        : "text";
const sum = (m: Model) => createHash("sha256").update(canonical(m)).digest("hex");
export const stripped = (model: Model): Model =>
  modelSchema.parse({
    concepts: model.concepts.map((c) => ({ ...c, mapping: {}, base: "", strict: false })),
    relations: model.relations,
    measures: model.measures ?? [],
    ...(model.paths?.length ? { paths: model.paths } : {}),
  });
export function portable(
  model: Model,
  namespace: string,
  version: number,
  format: "json" | "yaml",
  scope?: string[],
) {
  const ids = new Set(scope?.length ? scope : model.concepts.map((c) => c.id));
  if (!ids.size || [...ids].some((id) => !model.concepts.some((c) => c.id === id)))
    throw Error("EMPTY_SCOPE");
  const concepts = model.concepts.filter((c) => ids.has(c.id));
  if (concepts.some((c) => c.parent && !ids.has(c.parent))) throw Error("PARENT_REQUIRED");
  const body = stripped({
    concepts,
    relations: model.relations.filter((r) => ids.has(r.from) && ids.has(r.to)),
    measures: model.measures?.filter((x) => ids.has(x.concept)),
    paths: model.paths?.filter((p) =>
      [p.first, p.second].every((r) =>
        model.relations.some((x) => x.id === r && ids.has(x.from) && ids.has(x.to)),
      ),
    ),
  });
  const file = {
    format: "new-ontology/v1",
    namespace,
    version,
    scope: [...ids],
    exportedAt: new Date().toISOString(),
    digest: sum(body),
    model: body,
    bindings: concepts.filter((c) => c.base).map((c) => ({ concept: c.id, status: "unbound" })),
    omissions: {
      attachments: model.attachments?.length ?? 0,
      relations: model.relations.length - body.relations.length,
    },
  };
  const content =
    format === "yaml"
      ? stringify(file, { aliasDuplicateObjects: false })
      : JSON.stringify(file, null, 2);
  if (Buffer.byteLength(content) > 1_000_000) throw Error("TOO_LARGE");
  return content;
}
const s = z.string().max(500);
const native = z.object({
  data_layer: z.object({
    databases: z
      .array(
        z.object({
          id: s,
          schemas: z.array(
            z.object({
              name: s,
              tables: z.array(
                z.object({
                  id: s,
                  name: s,
                  description: z.string().default(""),
                  pk: z.array(s).default([]),
                  columns: z.array(
                    z.object({
                      id: s,
                      name: s,
                      type: s.default(""),
                      is_nullable: z.boolean().default(true),
                    }),
                  ),
                }),
              ),
            }),
          ),
        }),
      )
      .min(1),
    foreign_keys: z.array(z.object({ source_column_id: s, target_column_id: s })).default([]),
    joins: z.array(z.unknown()).default([]),
  }),
  semantic_layer: z.object({
    terms: z
      .array(
        z.object({
          id: s,
          name: s,
          description: z.string().default(""),
          represents: z.array(s).default([]),
          columns_attributes: z.array(z.object({ id: s, name: s, column_id: s })).default([]),
        }),
      )
      .default([]),
    semantic_fks: z
      .array(
        z.object({
          column_id: s,
          column_attribute_id: s,
          use_in_join_paths: z.boolean().default(true),
        }),
      )
      .default([]),
    sql_attributes: z.record(s, z.array(z.object({ name: s }))).default({}),
    custom_analyses: z.array(z.unknown()).default([]),
  }),
  zones: z.array(z.unknown()).default([]),
});
function parseSafe(text: string) {
  if (!text.trim() || Buffer.byteLength(text) > 1_000_000) throw Error("TOO_LARGE");
  const doc = parseDocument(text, {
    schema: "core",
    strict: true,
    uniqueKeys: true,
    merge: false,
    prettyErrors: false,
  });
  if (doc.errors.length || doc.warnings.length) throw Error("BAD_DOCUMENT");
  let count = 0;
  visit(doc, (_, node, path) => {
    if (
      ++count > 30000 ||
      path.length > 32 ||
      isAlias(node) ||
      (node && typeof node === "object" && "tag" in node && node.tag)
    )
      throw Error("UNSAFE_YAML");
  });
  const value = doc.toJS({ maxAliasCount: 0 }) as unknown;
  function check(v: unknown) {
    if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if (["__proto__", "prototype", "constructor", "<<"].includes(k)) throw Error("UNSAFE_YAML");
        check(x);
      }
  }
  check(value);
  return z.record(z.string(), z.unknown()).parse(value);
}
export function readModel(text: string, scope: string, expectedDatabase?: string): Proposal {
  const doc = parseSafe(text);
  const loss: string[] = [];
  const empty = { profiles: [], links: [], loss };
  if (doc.format === "new-ontology/v1" || Array.isArray(doc.concepts)) {
    if (expectedDatabase) throw Error("BAD_CONTRACT");
    const parsed = modelSchema.parse(doc.format ? doc.model : doc);
    if (
      validate(parsed).some((e) =>
        [
          "INVALID_PARENT",
          "PATH_DEPENDENCY",
          "ENDPOINT",
          "METRIC_DEPENDENCY",
          "DUPLICATE_ID",
        ].includes(e.code),
      )
    )
      throw Error("DEPENDENCY_REQUIRED");
    if (doc.format && sum(parsed) !== doc.digest) throw Error("BAD_DIGEST");
    if (
      parsed.concepts.some((c) => c.base) ||
      parsed.attachments?.length ||
      (Array.isArray(doc.bindings) && doc.bindings.length)
    )
      loss.push("物理绑定、授权和附件不随文件迁移，请在目标空间重新绑定");
    const omissions = z
      .object({ attachments: z.number(), relations: z.number() })
      .safeParse(doc.omissions);
    if (omissions.success && (omissions.data.attachments || omissions.data.relations))
      loss.push(
        "原范围未导出附件 " +
          omissions.data.attachments +
          " 份、跨范围关系 " +
          omissions.data.relations +
          " 条",
      );
    return {
      ...empty,
      model: stripped(parsed),
      format: "new-ontology/v1",
      origin: typeof doc.namespace === "string" ? doc.namespace.slice(0, 120) : undefined,
    };
  }
  if (!expectedDatabase && doc.version && doc.name && doc.datasets)
    return {
      ...empty,
      format: "Ossie",
      model: { concepts: [], relations: [] },
      blocked: true,
      loss: ["仅识别 Ossie 格式，数据集、表达式与权限不可直接转换，请导出 Auto-Ontology 原生 YAML"],
    };
  const { data_layer: data, semantic_layer: sem, zones } = native.parse(doc);
  if (
    expectedDatabase &&
    (data.databases.length !== 1 || data.databases[0].id !== expectedDatabase)
  )
    throw Error("SCOPE_DENIED");
  const model: Model = { concepts: [], relations: [] },
    sourceMap: Record<string, string> = {};
  const columns = new Map<string, { type: Concept; prop: Prop }[]>(),
    attributes = new Map<string, string>();
  const names = new Set<string>();
  for (const db of data.databases)
    for (const schema of db.schemas)
      for (const table of schema.tables) {
        const terms = sem.terms.filter((t) => t.represents.includes(table.id));
        const term = terms[0];
        const id = hashId(scope, db.id, table.id);
        let name = (term?.name || table.name).slice(0, 72);
        if (names.has(normalize(name)))
          name += " · " + schema.name.slice(0, 12) + " " + id.slice(-7);
        names.add(normalize(name));
        const c = baseConcept(id, name);
        sourceMap[id] = JSON.stringify([db.id, schema.name, table.id, term?.id]);
        c.description = (term?.description || table.description).slice(0, 2000);
        if (terms.length > 1 || (term && term.represents.length > 1))
          loss.push(name + " 多表或多术语映射拆为独立对象，请核实粒度");
        const keyIndex = (col: (typeof table.columns)[number]) => {
          const idx = table.pk.findIndex((k) => k === col.id || k === col.name);
          return idx < 0 ? Infinity : idx;
        };
        for (const col of [...table.columns].sort((a, b) => keyIndex(a) - keyIndex(b))) {
          const attr = term?.columns_attributes.find((a) => a.column_id === col.id);
          const p = baseProp(
            hashId(scope, db.id, table.id, col.id),
            (attr?.name || col.name).slice(0, 100),
            kindFor(col.type),
            table.pk.includes(col.name) || table.pk.includes(col.id),
          );
          p.required = p.key || !col.is_nullable;
          if (p.kind === "text" && !/text|character|char|string|uuid/i.test(col.type))
            loss.push(c.label + "." + col.name + " 已按文本处理");
          sourceMap[p.id] = JSON.stringify([db.id, table.id, col.id, attr?.id]);
          c.props.push(p);
          columns.set(col.id, [...(columns.get(col.id) ?? []), { type: c, prop: p }]);
        }
        if (!c.props.some((p) => p.key)) loss.push(name + " 缺少业务键，发布前请指定");
        model.concepts.push(c);
      }
  for (const t of sem.terms) {
    for (const attr of t.columns_attributes) attributes.set(attr.id, attr.column_id);
    if (!t.represents.length) {
      const c = baseConcept(hashId(scope, "term", t.id), t.name.slice(0, 100));
      c.description = t.description.slice(0, 2000);
      c.abstract = true;
      model.concepts.push(c);
      loss.push(c.label + " 无表映射，作为抽象概念导入");
    }
  }
  const seen = new Set<string>();
  function relation(a: string, b: string | undefined) {
    const left = columns.get(a),
      right = b ? columns.get(b) : undefined;
    if (left?.length !== 1 || right?.length !== 1) {
      loss.push("外键目标缺失或跨库标识不唯一，未自动连接");
      return;
    }
    const l = left[0],
      r = right[0],
      id = hashId(scope, l.prop.id, r.prop.id);
    if (seen.has(id)) return;
    seen.add(id);
    sourceMap[id] = JSON.stringify([sourceMap[l.prop.id], sourceMap[r.prop.id]]);
    model.relations.push(
      edge(
        id,
        l.type.id,
        r.type.id,
        ("关联 " + r.type.label + " · " + l.prop.label).slice(0, 100),
        l.type.label,
      ),
    );
  }
  for (const fk of data.foreign_keys) relation(fk.source_column_id, fk.target_column_id);
  for (const fk of sem.semantic_fks)
    if (fk.use_in_join_paths) relation(fk.column_id, attributes.get(fk.column_attribute_id));
    else loss.push("已禁用的语义连接保留为未采用");
  for (const x of Object.values(sem.sql_attributes).flat())
    loss.push("SQL 指标待人工重建 · " + x.name.slice(0, 100));
  if (zones.length || data.joins.length || sem.custom_analyses.length)
    loss.push("未迁移区域权限、自由连接及自定义分析");
  loss.push("外部认证、列样本与 SQL 正文不导入。请核实业务键、关系基数和物理绑定");
  return { ...empty, format: "Auto-Ontology", model: modelSchema.parse(model), sourceMap };
}

type Unit = { id: string; label: string; parentType: string; body: Record<string, unknown> };
function units(m: Model): Map<string, Unit> {
  const out = new Map<string, Unit>();
  function add(body: { id: string; label: string }, parentType: string) {
    out.set(body.id, { id: body.id, label: body.label, parentType, body: { ...body } });
  }
  for (const { props, ...c } of m.concepts) {
    add(c, "concept");
    for (const p of props) add(p, "prop/" + c.id);
  }
  for (const r of m.relations) add(r, "relation");
  for (const d of m.measures ?? []) add(d, "measure");
  for (const p of m.paths ?? []) add(p, "path");
  return out;
}
export type Delta = {
  path: string;
  id: string;
  label: string;
  field: string;
  state: "add" | "update" | "conflict" | "manual" | "missing" | "ignored" | "locked";
  before?: unknown;
  now?: unknown;
  incoming?: unknown;
  token: string;
};
export function compareModels(
  baseline: Model,
  current: Model,
  next: Model,
  locks: string[],
  ignored: string[],
) {
  const a = units(baseline),
    b = units(current),
    c = units(next),
    out: Delta[] = [];
  for (const id of new Set([...c.keys(), ...a.keys()])) {
    const prev = a.get(id),
      live = b.get(id),
      incoming = c.get(id);
    function push(
      field: string,
      state: Delta["state"],
      before?: unknown,
      now?: unknown,
      value?: unknown,
    ) {
      const path = id + "/" + field,
        token = hashId(path, canonical(value ?? null));
      out.push({
        path,
        id,
        field,
        label: (incoming ?? prev)!.label,
        state:
          locks.includes(path) || locks.includes(id)
            ? "locked"
            : ignored.includes(token)
              ? "ignored"
              : state,
        before,
        now,
        incoming: value,
        token,
      });
    }
    if (!incoming) {
      if (live && prev) push("*", "missing", prev.body, live.body);
      continue;
    }
    if (!live) {
      push("*", prev ? "manual" : "add", prev?.body, undefined, incoming.body);
      continue;
    }
    if (incoming.parentType !== live.parentType) throw Error("ID_COLLISION");
    for (const [field, value] of Object.entries(incoming.body)) {
      if (field === "mapping" && incoming.body.base) {
        const missing = Object.entries(value as Record<string, string>).some(
          ([k, v]) => (live.body.mapping as Record<string, string>)[k] !== v,
        );
        if (!missing) continue;
      }
      if (field === "id" || canonical(live.body[field]) === canonical(value)) continue;
      // A portable file can never detach or alter an existing binding.
      if ((field === "base" || field === "mapping" || field === "strict") && !incoming.body.base)
        continue;
      const before = prev?.body[field],
        now = live.body[field];
      const state =
        prev && canonical(before) === canonical(now)
          ? "update"
          : prev && canonical(before) === canonical(value)
            ? "manual"
            : "conflict";
      push(field, state, before, now, value);
    }
  }
  return out;
}
export function applySelection(
  current: Model,
  basemodel: Model,
  next: Model,
  changes: Delta[],
  paths: string[],
) {
  const selected = new Set(paths);
  const live = units(current),
    base = units(basemodel),
    source = units(next);
  for (const path of selected) {
    const d = changes.find((x) => x.path === path);
    if (!d || ["locked", "ignored", "missing"].includes(d.state)) throw Error("STALE_SELECTION");
    const u = source.get(d.id)!;
    if (d.field === "*") {
      live.set(d.id, structuredClone(u));
      base.set(d.id, structuredClone(u));
    } else {
      const x = live.get(d.id)!;
      x.body[d.field] = u.body[d.field];
      if (!base.has(d.id)) base.set(d.id, structuredClone(u));
      base.get(d.id)!.body[d.field] = u.body[d.field];
    }
  }
  function build(map: Map<string, Unit>, original: Model, check = true) {
    const list = [...map.values()];
    const group = (k: string) => list.filter((x) => x.parentType === k).map((x) => x.body);
    for (const x of list)
      if (x.parentType.startsWith("prop/") && !map.has(x.parentType.slice(5)))
        throw Error("DEPENDENCY_REQUIRED");
    const result = modelSchema.parse({
      ...original,
      concepts: group("concept").map((c) => ({ ...c, props: group("prop/" + c.id) })),
      relations: group("relation"),
      measures: group("measure"),
      ...(group("path").length ? { paths: group("path") } : {}),
    });
    if (
      check &&
      validate(result).some((e) =>
        [
          "INVALID_PARENT",
          "PATH_DEPENDENCY",
          "ENDPOINT",
          "METRIC_DEPENDENCY",
          "DUPLICATE_ID",
        ].includes(e.code),
      )
    )
      throw Error("DEPENDENCY_REQUIRED");
    return result;
  }
  // Baselines also need a container for newly accepted properties of existing local types.
  for (const u of base.values())
    if (u.parentType.startsWith("prop/")) {
      const id = u.parentType.slice(5);
      if (!base.has(id) && source.has(id)) base.set(id, structuredClone(source.get(id)!));
    }
  const draft = build(live, current);
  for (const c of draft.concepts) {
    const old = current.concepts.find((x) => x.id === c.id);
    const fields = new Set(
      [...c.props, ...draft.relations.filter((r) => r.from === c.id)].map((p) => p.id),
    );
    const incoming = next.concepts.find((x) => x.id === c.id);
    const accepted = Object.entries(incoming?.mapping ?? {}).filter(
      ([k]) => selected.has(k + "/*") && fields.has(k) && c.base === incoming?.base,
    );
    c.mapping = {
      ...old?.mapping,
      ...Object.fromEntries(Object.entries(c.mapping).filter(([k]) => fields.has(k))),
      ...Object.fromEntries(accepted),
    };
  }
  return { draft, baseline: build(base, basemodel, false) };
}
