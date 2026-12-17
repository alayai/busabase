import {
  canonical,
  checkRows,
  empty,
  idsOf,
  normalize,
  propsOf,
  valid,
  type Model,
  type Prop,
  type Row,
} from "./model";
import { hashId } from "./discovery";

export type FusionSummary = {
  workspace: boolean;
  sources: { id: string; name: string; objects: string[]; records: number }[];
  unique: number;
  duplicates: number;
  reconciliation?: {
    object: string;
    source: string;
    present: number;
    missing: number;
    onlyHere: number;
    shared: number;
  }[];
  conflicts: { object: string; fields: string[]; sources: string[] }[];
};
export type Feed = {
  id: string;
  name: string;
  tables: {
    concept: string;
    rows: { values: Row["values"]; links: Record<string, unknown[]> }[];
  }[];
};
function identity(concept: string, parts: unknown[]) {
  if (!parts.length || parts.some(empty)) throw Error("EXTERNAL_KEY");
  return canonical([concept, ...parts.map((x) => (typeof x === "string" ? normalize(x) : x))]);
}
function scalar(p: Prop, v: unknown) {
  if (empty(v)) return null;
  if (!["string", "number", "boolean"].includes(typeof v)) throw Error("EXTERNAL_TYPE");
  if (p.kind === "number") {
    if (!/^-?\d+(?:\.\d+)?$/.test(String(v))) throw Error("EXTERNAL_TYPE");
    const n = Number(v);
    if (
      !Number.isFinite(n) ||
      Math.abs(n) > Number.MAX_SAFE_INTEGER ||
      (typeof v === "string" && String(n) !== v.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""))
    )
      throw Error("EXTERNAL_PRECISION");
    return n;
  }
  if (p.kind === "checkbox" && typeof v !== "boolean") throw Error("EXTERNAL_TYPE");
  const value = p.kind === "checkbox" ? v : String(v);
  if (!valid(p, value)) throw Error("EXTERNAL_TYPE");
  return value;
}
// Resolve all primary keys before joining. A duplicate may contribute provenance
// but never a second metric row. Disagreement prevents calculating a total.
export function fuse(m: Model, local: Row[], feeds: Feed[], workspace: boolean) {
  const concepts = new Map(m.concepts.map((c) => [c.id, c]));
  const byKey = new Map<string, Row>();
  const provenance = new Map<string, string[]>();
  const summary: FusionSummary = {
    workspace,
    unique: 0,
    duplicates: 0,
    conflicts: [],
    sources: [],
  };
  const parts = (id: string) => propsOf(m, concepts.get(id)!).filter((p) => p.key);
  const pending: { row: Row; links: Record<string, unknown[]>; prior: Row }[] = [];
  if (workspace)
    for (const row of local) {
      const key = identity(
        row.concept,
        parts(row.concept).map((p) => row.values[p.id]),
      );
      if (byKey.has(key)) throw Error("EXTERNAL_KEY");
      byKey.set(key, row);
      provenance.set(row.id, ["workspace"]);
    }
  for (const feed of feeds) {
    const objects = new Set<string>();
    let records = 0;
    for (const table of feed.tables) {
      const c = concepts.get(table.concept);
      if (!c || c.abstract) throw Error("EXTERNAL_MAPPING");
      objects.add(c.label);
      const fields = propsOf(m, c);
      for (const data of table.rows) {
        const values = Object.fromEntries(fields.map((p) => [p.id, scalar(p, data.values[p.id])]));
        const key = identity(
          c.id,
          parts(c.id).map((p) => values[p.id]),
        );
        const row: Row = {
          id: hashId("external", key),
          head: hashId(c.id, canonical([values, data.links])),
          concept: c.id,
          values,
        };
        const prior = byKey.get(key) ?? row;
        if (prior === row) {
          byKey.set(key, row);
          provenance.set(row.id, []);
        } else summary.duplicates++;
        const origins = provenance.get(prior.id)!;
        if (origins.includes(feed.id)) throw Error("EXTERNAL_DUPLICATE_KEY");
        origins.push(feed.id);
        records++;
        pending.push({ row, prior, links: data.links });
      }
    }
    summary.sources.push({ id: feed.id, name: feed.name, objects: [...objects], records });
  }
  for (const { row, links } of pending) {
    for (const [rid, values] of Object.entries(links)) {
      if (values.every(empty)) continue;
      const r = m.relations.find((r) => r.id === rid && r.from === row.concept);
      if (!r || r.many) throw Error("EXTERNAL_MAPPING");
      const keys = parts(r.to);
      if (keys.length !== values.length) throw Error("EXTERNAL_MAPPING");
      const target = byKey.get(
        identity(
          r.to,
          keys.map((p, i) => scalar(p, values[i])),
        ),
      );
      if (!target) throw Error("EXTERNAL_ORPHAN");
      row.values[r.id] = target.id;
    }
  }
  for (const { row, prior } of pending) {
    if (prior === row) continue;
    const c = concepts.get(row.concept)!;
    const different = propsOf(m, c)
      .filter((p) => {
        const a = row.values[p.id],
          b = prior.values[p.id];
        if (empty(a) && empty(b)) return false;
        return p.key && typeof a === "string" && typeof b === "string"
          ? normalize(a) !== normalize(b)
          : canonical(a) !== canonical(b);
      })
      .map((p) => p.label);
    for (const r of m.relations.filter((r) => r.from === row.concept)) {
      if (canonical(idsOf(row.values[r.id]).sort()) !== canonical(idsOf(prior.values[r.id]).sort()))
        different.push(r.label);
    }
    if (different.length && summary.conflicts.length < 20)
      summary.conflicts.push({
        object: c.label,
        fields: different,
        sources: provenance.get(prior.id)!,
      });
  }
  const rows = Array.from(byKey.values());
  const sources = [...(workspace ? ["workspace"] : []), ...feeds.map((f) => f.id)];
  summary.reconciliation = m.concepts.flatMap((c) => {
    const keys = rows.filter((r) => r.concept === c.id).map((r) => provenance.get(r.id)!);
    return sources
      .filter(
        (id) =>
          id === "workspace" ||
          feeds.some((f) => f.id === id && f.tables.some((t) => t.concept === c.id)),
      )
      .map((id) => {
        const found = keys.filter((x) => x.includes(id));
        const shared = found.filter((x) => x.length > 1).length;
        return {
          object: c.label,
          source: id,
          present: found.length,
          missing: keys.length - found.length,
          onlyHere: found.length - shared,
          shared,
        };
      });
  });
  summary.unique = rows.length;
  if (checkRows(m, rows).length) throw Error("EXTERNAL_CONSTRAINT");
  return { rows, summary, provenance };
}
