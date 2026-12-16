import { normalize, propsOf, type Model, type Source } from "./model";

const equal = (a: string, b: string) => normalize(a) === normalize(b);
export function mappingSuggestions(current: Model, sources: Source[]) {
  const draft = structuredClone(current);
  const changes: string[] = [];
  const issues: string[] = [];
  const concrete = draft.concepts.filter((c) => !c.abstract);
  const candidates = new Map<string, string>();
  const reserved = new Set(concrete.map((c) => c.base).filter(Boolean));
  for (const c of concrete) {
    if (c.base) continue;
    const aliases = [c.label, ...c.aliases.split(/[,，;；、\n]/)].map(normalize).filter(Boolean);
    const tables = sources.filter(
      (s) => aliases.includes(normalize(s.name)) || aliases.includes(normalize(s.slug)),
    );
    if (tables.length !== 1) {
      issues.push(c.label + (tables.length ? " · 多张表同名，请选择" : " · 没有同名表"));
      continue;
    }
    candidates.set(c.id, tables[0].id);
  }
  for (const c of concrete) {
    const chosen = candidates.get(c.id);
    if (!chosen) continue;
    if (reserved.has(chosen) || [...candidates.values()].filter((v) => v === chosen).length > 1) {
      issues.push(c.label + " · 多个对象指向同一张表");
      continue;
    }
    const table = sources.find((s) => s.id === chosen);
    if (!table) continue;
    const keys = propsOf(draft, c).filter((p) => p.key);
    if (
      !keys.length ||
      !keys.every((k) => {
        const match = table.fields.filter((f) => equal(f.name, k.label) || equal(f.slug, k.label));
        return match.length === 1 && match[0].type === k.kind;
      })
    ) {
      issues.push(c.label + " · 业务键缺失、重名或类型不一致");
      continue;
    }
    c.base = chosen;
    c.strict = false;
    changes.push(c.label + " → " + table.name + " · 监测模式");
  }
  for (const c of concrete) {
    const s = sources.find((s) => s.id === c.base);
    if (!s) continue;
    const fields = [...propsOf(draft, c), ...draft.relations.filter((r) => r.from === c.id)];
    const suggested = new Map<string, string>();
    for (const p of fields) {
      if (c.mapping[p.id]) continue;
      const list = s.fields.filter((f) => equal(p.label, f.name) || equal(p.label, f.slug));
      const f = list[0];
      const valid =
        list.length === 1 &&
        ("kind" in p
          ? f.type === p.kind &&
            (p.kind !== "select" || p.choices.every((v) => f.choices?.includes(v)))
          : f.type === "relation" &&
            !!f.target &&
            f.target === concrete.find((x) => x.id === p.to)?.base &&
            (f.multiple !== false) === p.many);
      if (!valid) {
        issues.push(c.label + " · " + p.label + " 缺少唯一且类型相符的列");
        continue;
      }
      suggested.set(p.id, f.id);
    }
    for (const [id, field] of suggested) {
      const label = c.label + " · " + fields.find((p) => p.id === id)?.label;
      if (
        Object.values(c.mapping).includes(field) ||
        [...suggested.values()].filter((v) => v === field).length > 1
      ) {
        issues.push(label + " · 同一列被多处引用");
        continue;
      }
      c.mapping[id] = field;
      changes.push(label + " → " + s.name + "." + s.fields.find((f) => f.id === field)?.slug);
    }
  }
  return { draft, changes, issues };
}
