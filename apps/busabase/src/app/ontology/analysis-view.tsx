"use client";
import { useState } from "react";
import { propsOf, type Model } from "busabase-core/ontology/model";
import type { Intent } from "busabase-core/ontology/query";
import type { Analysis } from "busabase-core/ontology/analysis-report";

export function AnalysisControls({
  model,
  root,
  update,
}: {
  model: Model;
  root?: string;
  update: (v: Partial<Intent>) => void;
}) {
  const [mode, set] = useState(""),
    [v, save] = useState<Partial<Intent>>({});
  const owner = model.measures?.find((d) => d.id === v.metric)?.concept;
  const c = model.concepts.find((c) => c.id === owner);
  const fields = c ? propsOf(model, c) : [];
  const patch = (change: Partial<Intent>) => {
    const next = { ...v, ...change };
    save(next);
    update(next);
  };
  const a = v.analysis;
  const months = model.measures?.filter((d) => d.timeField) ?? [];
  if (!months.length && !model.relations.length) return null;
  let from = root;
  for (const h of v.hops ?? []) {
    const r = model.relations.find((r) => r.id === h.relation);
    from = h.reverse ? r?.from : r?.to;
  }
  return (
    <details className="on-card">
      <summary>高级分析与关系路径{mode ? " · 已启用" : ""}</summary>
      <label>
        分析方式
        <select
          value={mode}
          onChange={(e) => {
            set(e.target.value);
            const first = months[0]?.id;
            const next: Partial<Intent> =
              e.target.value === "period"
                ? {
                    metric: first,
                    month: undefined,
                    group: undefined,
                    root: undefined,
                    path: undefined,
                    filters: [],
                    analysis: {
                      metrics: [first],
                      from: "",
                      to: "",
                      order: "value",
                      top: 10,
                      logic: "all",
                    },
                  }
                : e.target.value === "graph"
                  ? {
                      metric: undefined,
                      month: undefined,
                      group: undefined,
                      path: undefined,
                      filters: [],
                      hops: [],
                    }
                  : {};
            save(next);
            update(next);
          }}
        >
          <option value="">常规提问</option>
          {months.length > 0 && <option value="period">区间与多指标</option>}
          {!!model.relations.length && <option value="graph">逐跳关联</option>}
        </select>
      </label>
      {mode && <small>使用下方结构化条件生成计划，仍可选择数据来源和核验证据。</small>}
      {a && (
        <>
          <label>
            起始月份
            <input
              type="month"
              value={a.from}
              onChange={(e) => patch({ analysis: { ...a, from: e.target.value } })}
            />
          </label>
          <label>
            结束月份
            <input
              type="month"
              value={a.to}
              onChange={(e) => patch({ analysis: { ...a, to: e.target.value } })}
            />
          </label>
          <label>
            主指标
            <select
              value={v.metric}
              onChange={(e) =>
                patch({
                  metric: e.target.value,
                  group: undefined,
                  filters: [],
                  analysis: { ...a, metrics: [e.target.value] },
                })
              }
            >
              {months.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          {months
            .filter((d) => d.concept === owner && d.id !== v.metric)
            .map((d) => (
              <label key={d.id} className="on-check">
                <input
                  type="checkbox"
                  checked={a.metrics.includes(d.id)}
                  disabled={a.metrics.length >= 5 && !a.metrics.includes(d.id)}
                  onChange={(e) =>
                    patch({
                      analysis: {
                        ...a,
                        metrics: e.target.checked
                          ? [...a.metrics, d.id]
                          : a.metrics.filter((id) => id !== d.id),
                      },
                    })
                  }
                />
                {d.label}
              </label>
            ))}
          <label>
            排名维度
            <select
              value={v.group ?? ""}
              onChange={(e) => patch({ group: e.target.value || undefined })}
            >
              <option value="">不排名</option>
              {fields.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {v.group && (
            <label>
              末月排序
              <select
                value={a.order}
                onChange={(e) =>
                  patch({ analysis: { ...a, order: e.target.value as typeof a.order } })
                }
              >
                <option value="value">数值</option>
                <option value="yoy">同比</option>
                <option value="mom">环比</option>
              </select>
            </label>
          )}
          <label>
            条件组合
            <select
              value={a.logic}
              onChange={(e) =>
                patch({ analysis: { ...a, logic: e.target.value as typeof a.logic } })
              }
            >
              <option value="all">全部满足</option>
              <option value="any">任一满足</option>
            </select>
          </label>
          {v.filters?.map((f, i) => (
            <div key={i} className="oq-bar">
              <select
                aria-label="分析属性"
                value={f.field}
                onChange={(e) =>
                  patch({
                    filters: v.filters?.map((x, j) =>
                      i === j ? { ...x, field: e.target.value } : x,
                    ),
                  })
                }
              >
                {fields.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <input
                aria-label="分析等值"
                value={f.value}
                onChange={(e) =>
                  patch({
                    filters: v.filters?.map((x, j) =>
                      i === j ? { ...x, value: e.target.value } : x,
                    ),
                  })
                }
              />
              <button
                type="button"
                onClick={() => patch({ filters: v.filters?.filter((_, j) => j !== i) })}
              >
                移除条件
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={!fields.length || v.filters?.length === 8}
            onClick={() =>
              patch({ filters: [...(v.filters ?? []), { field: fields[0].id, value: "" }] })
            }
          >
            增加条件
          </button>
        </>
      )}
      {v.hops && (
        <>
          <p>{root ? "请按行进方向依次添加关系" : "先选择起点实例，最多五跳"}</p>
          {v.hops.map((h, i) => {
            const r = model.relations.find((x) => x.id === h.relation);
            return (
              <span key={i}>
                {i + 1} · {h.reverse ? r?.inverse : r?.label}　
              </span>
            );
          })}
          <select
            aria-label="追加关系"
            value=""
            disabled={v.hops.length >= 5}
            onChange={(e) =>
              patch({
                hops: [
                  ...(v.hops ?? []),
                  { relation: e.target.value.slice(1), reverse: e.target.value.startsWith("-") },
                ],
              })
            }
          >
            <option value="" disabled>
              追加关系
            </option>
            {model.relations.flatMap((r) => [
              ...(from && r.from !== from
                ? []
                : [
                    <option key={r.id} value={"+" + r.id}>
                      {r.label}
                    </option>,
                  ]),
              ...(from && r.to !== from
                ? []
                : [
                    <option key={"-" + r.id} value={"-" + r.id}>
                      {r.inverse}（反向）
                    </option>,
                  ]),
            ])}
          </select>
          <button
            type="button"
            disabled={!v.hops.length}
            onClick={() => patch({ hops: v.hops?.slice(0, -1) })}
          >
            移除末跳
          </button>
        </>
      )}
    </details>
  );
}
const pct = (v: number | null) => (v === null ? "—" : (100 * v).toFixed(1) + "%");
export function AnalysisView({
  analysis,
  version,
  onDrill,
}: {
  analysis: Analysis;
  version?: number;
  onDrill: (metric: string, month: string, key?: string) => void;
}) {
  const lines = ["业务分析 v" + version, analysis.from + " 至 " + analysis.to];
  for (const s of analysis.series) {
    const display = (n: number | null) =>
      s.unit === "%" ? pct(n) : n === null ? "—" : n + " " + s.unit;
    lines.push(s.label + " · 区间值 " + display(s.total));
    for (const p of s.points)
      lines.push(
        p.month +
          " " +
          display(p.value) +
          " 同比 " +
          pct(p.yoy) +
          " 环比 " +
          pct(p.mom) +
          " · " +
          p.count +
          " 条",
      );
    for (const r of s.ranking)
      lines.push(r.key + " " + display(r.value) + " 同比 " + pct(r.yoy) + " 环比 " + pct(r.mom));
  }
  return (
    <section aria-label="趋势分析报告">
      <h3>
        {analysis.from} 至 {analysis.to}
      </h3>
      <button
        type="button"
        onClick={() => {
          const a = document.createElement("a");
          a.download = "analysis-" + analysis.to + ".txt";
          a.href = URL.createObjectURL(
            new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
          );
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }}
      >
        下载分析报告
      </button>
      <p>点击月份或排名查看对应记录。无数据或基期为零时，增长率显示为 —。</p>
      {analysis.series.map((s) => {
        const max = Math.max(1, ...s.points.map((p) => Math.abs(p.value ?? 0)));
        const value = (n: number | null) =>
          s.unit === "%"
            ? pct(n)
            : n === null
              ? "—"
              : n.toLocaleString("zh-CN", { maximumFractionDigits: 6 }) + s.unit;
        return (
          <article key={s.metric} className="on-card">
            <strong>
              {s.label} · 区间值 {value(s.total)}
            </strong>
            {s.points.map((p) => (
              <div key={p.month} style={{ margin: "12px 0" }}>
                <button
                  type="button"
                  disabled={!p.count}
                  onClick={() => onDrill(s.metric, p.month)}
                >
                  {p.month} · {value(p.value)}
                </button>
                <small>
                  {" "}
                  同比 {pct(p.yoy)}　环比 {pct(p.mom)}
                </small>
                <div style={{ height: 7, borderRadius: 4, background: "var(--line)" }}>
                  <div
                    style={{
                      height: 7,
                      borderRadius: 4,
                      width: (Math.abs(p.value ?? 0) / max) * 100 + "%",
                      background: (p.value ?? 0) < 0 ? "#ae4321" : "var(--accent)",
                    }}
                  />
                </div>
              </div>
            ))}
            {!!s.ranking.length && <h4>{analysis.to} 排名</h4>}
            {s.ranking.map((r, i) => (
              <p key={r.key}>
                <button
                  type="button"
                  disabled={r.key === "未填写"}
                  onClick={() => onDrill(s.metric, analysis.to, r.key)}
                >
                  {i + 1} · {r.key} · {value(r.value)}
                </button>{" "}
                同比 {pct(r.yoy)}　环比 {pct(r.mom)}
              </p>
            ))}
          </article>
        );
      })}
    </section>
  );
}
