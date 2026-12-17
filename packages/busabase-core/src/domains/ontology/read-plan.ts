import { propsOf, type Model, type Row } from "./model";
import { formula, glossary, reference, graphLimits, type Answer, type Intent } from "./query";

export type Engine = "postgres" | "model";
export type ReadPlan = {
  federation?: import("./fusion").FusionSummary;
  retrieval?: {
    scope: "candidate" | "result" | "publication";
    state: "approved";
    polarity: "positive";
    blocks: number;
    verify: "live";
  };
  format: "ontology.read.v1";
  engine: Engine;
  steps: {
    operation: "term" | "root" | "relations" | "aggregate" | "evidence";
    description: string;
  }[];
  parameters: { label: string; value: string }[];
  limits: { records: number; paths: number; citations: number; groups: number };
  graph?: {
    depth: number;
    edges: number;
    visits: number;
    hops: { relation: string; reverse: boolean }[];
  };
};
export function compileReadPlan(m: Model, rows: Row[], intent: Intent, engine: Engine): ReadPlan {
  const steps: ReadPlan["steps"] = [],
    parameters: ReadPlan["parameters"] = [];
  const metric = m.measures?.find((d) => d.id === intent.metric);
  const grain = m.concepts.find((c) => c.id === metric?.concept);
  const root = rows.find((r) => r.id === intent.root);
  const path = m.paths?.find((p) => p.id === intent.path);
  const term = glossary(m).find((t) => t.id === intent.term);
  const concept = (id: string) => m.concepts.find((c) => c.id === id)?.label;
  const field = (id: string) => {
    const owner =
      grain && propsOf(m, grain).some((f) => f.id === id)
        ? grain
        : m.concepts.find((c) => c.props.some((p) => p.id === id));
    const prop = owner && propsOf(m, owner).find((p) => p.id === id);
    if (!owner || !prop) throw Error("UNKNOWN_FIELD");
    return owner.label + " · " + prop.label;
  };
  if (term)
    steps.push({ operation: "term", description: "核对已发布" + term.kind + " · " + term.label });
  if (root) {
    steps.push({ operation: "root", description: "限定起点 · " + reference(m, root).label });
  }
  if (intent.hops) {
    steps.push({
      operation: "relations",
      description: intent.hops
        .map((h) => {
          const r = m.relations.find((r) => r.id === h.relation)!;
          return [
            concept(h.reverse ? r.to : r.from),
            h.reverse ? r.inverse : r.label,
            concept(h.reverse ? r.from : r.to),
          ].join(" → ");
        })
        .join(" · "),
    });
  } else if (path) {
    const step = (id: string, reverse: boolean) => {
      const edge = m.relations.find((r) => r.id === id);
      if (!edge) throw Error("UNKNOWN_RELATION");
      return [
        concept(reverse ? edge.to : edge.from),
        reverse ? edge.inverse + "（反向）" : edge.label,
        concept(reverse ? edge.from : edge.to),
      ].join(" → ");
    };
    steps.push({
      operation: "relations",
      description:
        path.label +
        " · " +
        step(path.first, path.reverseFirst) +
        " · " +
        step(path.second, path.reverseSecond),
    });
  } else if (root && root.concept !== grain?.id) {
    steps.push({
      operation: "relations",
      description: "查询直接关联" + (intent.target ? " · " + concept(intent.target) : ""),
    });
  }
  if (intent.analysis) {
    parameters.push(
      { label: "分析期间", value: intent.analysis.from + " 至 " + intent.analysis.to },
      { label: "筛选方式", value: intent.analysis.logic === "all" ? "同时满足" : "任一满足" },
    );
    if (intent.group)
      parameters.push({
        label: "末月排名",
        value:
          { value: "指标值", mom: "环比", yoy: "同比" }[intent.analysis.order] +
          "前 " +
          intent.analysis.top,
      });
    steps.push({
      operation: "aggregate",
      description: intent.analysis.metrics
        .map((id) => {
          const d = m.measures!.find((d) => d.id === id)!;
          return d.label + " · " + formula(m, d);
        })
        .join(" / "),
    });
  } else if (metric)
    steps.push({ operation: "aggregate", description: metric.label + " · " + formula(m, metric) });
  if (intent.evidence)
    steps.push({
      operation: "evidence",
      description: "回查已批准的肯定事实，核实来源权限、原句和修订",
    });
  if (intent.month) parameters.push({ label: "统计月份", value: intent.month });
  for (const [i,f] of intent.filters.entries())
    parameters.push({ label: (intent.analysis?.pinGroup&&i===intent.filters.length-1?"另限定分组 · ":"")+field(f.field) + " 等于", value: f.value });
  if (intent.group) parameters.push({ label: "分组", value: field(intent.group) });
  if (intent.offset) parameters.push({ label: "跳过记录数", value: String(intent.offset) });
  if (intent.candidate) parameters.push({ label: "指定事实", value: intent.candidate });
  return {
    format: "ontology.read.v1",
    ...(intent.evidence
      ? {
          retrieval: {
            scope: intent.candidate
              ? ("candidate" as const)
              : intent.metric || intent.root
                ? ("result" as const)
                : ("publication" as const),
            state: "approved" as const,
            polarity: "positive" as const,
            blocks: 20,
            verify: "live" as const,
          },
        }
      : {}),
    engine,
    steps,
    parameters,
    limits: { records: 100, groups: 100, paths: 100, citations: 20 },
    ...(engine === "model" && (path || root || metric)
      ? {
          graph: {
            ...graphLimits,
            depth: intent.hops?.length ?? (path ? 2 : 1),
            hops:
              intent.hops ??
              (path
                ? [
                    { relation: path.first, reverse: path.reverseFirst },
                    { relation: path.second, reverse: path.reverseSecond },
                  ]
                : []),
          },
        }
      : {}),
  };
}

export function readReceipt(plan: ReadPlan, answer: Answer) {
  return {
    format: plan.format,
    engine: plan.engine,
    status: answer.status,
    matched: answer.count ?? null,
    returned: answer.records?.length ?? 0,
    paths: answer.paths?.length ?? 0,
    citations: answer.citations?.length ?? 0,
    groups: answer.groups?.length ?? 0,
    truncated: answer.truncated === true,
  };
}
