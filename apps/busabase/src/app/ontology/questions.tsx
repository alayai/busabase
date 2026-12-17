"use client";
import {
  type Filter,
  type Metric,
  type Row,
  type Model,
  propsOf,
  uid,
} from "busabase-core/ontology/model";
import { type Answer, formula, type Intent, reference } from "busabase-core/ontology/query";
import type { ReadPlan, readReceipt } from "busabase-core/ontology/read-plan";
import {
  ArrowRight,
  BookOpen,
  Check,
  FlaskConical,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Info, request } from "./client";
import { InstancePicker, lookup } from "./instance-picker";
import "./questions.css";
import { AnalysisControls, AnalysisView } from "./analysis-view";

type Props = {
  initialRoot?: string;
  graph?: (r: Row) => void;
  info: Info;
  draft: Model;
  locked: boolean;
  change: (m: Model) => void;
};
type Plan = {
  trace: string;
  signature: string;
  expires: string;
  version: number;
  plan: Intent;
  engine: "postgres" | "model";
  planHash: string;
  compiled: ReadPlan;
  compiledHash: string;
  parser: string;
  modelCalls: number;
  matched?: string;
};
type Reply = Answer &
  Partial<Plan> & {
    elapsed?: number;
    readAt?: string;
    watermark?: string;
    receipt?: ReturnType<typeof readReceipt>;
    cost?: {
      sources: number;
      externalRows: number;
      duplicates: number;
      modelCalls: number;
      planningMs: number;
      executionMs: number;
    };
  };
type Catalog = {
  external?: { id: string; name: string; objects: string[] }[];
  parserModel?: string | null;
  metrics: { id: string; label: string; formula: string; certified: boolean; test?: string }[];
};
const status = {
  answered: "已回答",
  clarify: "需澄清",
  partial: "部分结果",
  unanswerable: "无法回答",
};
function RuleEditor({ draft: m, change, locked, info }: Props) {
  const [value, select] = useState(""),
    [preview, set] = useState<Answer>(),
    [error, warn] = useState("");
  const metrics = m.measures ?? [],
    d = metrics.find((x) => x.id === value) ?? metrics[0];
  const types = m.concepts.filter((c) => !c.abstract);
  const c = types.find((x) => x.id === d?.concept),
    fields = c ? propsOf(m, c) : [];
  function patch(p: Partial<Metric>) {
    set(undefined);
    change({ ...m, measures: metrics.map((x) => (x === d ? { ...x, ...p } : x)) });
  }
  const options = fields.map((f) => (
    <option key={f.id} value={f.id}>
      {f.label}
    </option>
  ));
  function condition(f: Filter, edit: (p: Filter) => void) {
    return (
      <>
        <select
          aria-label="条件属性"
          value={f.field}
          onChange={(e) => edit({ ...f, field: e.target.value })}
        >
          {options}
        </select>
        <select
          aria-label="比较方式"
          value={f.op}
          onChange={(e) => edit({ ...f, op: e.target.value as Filter["op"] })}
        >
          <option value="eq">等于</option>
          <option value="ne">不等于</option>
          <option value="gt">大于</option>
          <option value="lt">小于</option>
        </select>
        <input
          aria-label="条件值"
          value={f.value}
          onChange={(e) => edit({ ...f, value: e.target.value })}
        />
      </>
    );
  }
  const directions = m.relations.flatMap((r) => [
    { value: r.id, label: r.label },
    { value: "-" + r.id, label: r.inverse + "（反向）" },
  ]);
  return (
    <fieldset className="oq-editor" disabled={locked}>
      <div className="oq-bar">
        <h3>指标定义</h3>
        <select
          aria-label="编辑指标"
          value={d?.id ?? ""}
          onChange={(e) => {
            select(e.target.value);
            set(undefined);
          }}
        >
          {metrics.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="outline"
          disabled={!types.length}
          onClick={() => {
            const id = uid("metric"),
              concept = types[0];
            change({
              ...m,
              measures: [
                ...metrics,
                {
                  id,
                  label: "新指标",
                  fn: "count",
                  concept: concept.id,
                  field: propsOf(m, concept)[0]?.id ?? "field",
                  unit: "",
                },
              ],
            });
            select(id);
            set(undefined);
          }}
        >
          <Plus size={15} />
          新增指标
        </button>
      </div>
      {d && (
        <>
          <div className="oq-form">
            <label>
              指标名称
              <input value={d.label} onChange={(e) => patch({ label: e.target.value })} />
            </label>
            <label>
              业务别名
              <input value={d.aliases ?? ""} onChange={(e) => patch({ aliases: e.target.value })} />
            </label>
            <label>
              负责人
              <input value={d.steward ?? ""} onChange={(e) => patch({ steward: e.target.value })} />
            </label>
            <label>
              聚合粒度
              <select
                value={d.concept}
                onChange={(e) => {
                  const a = types.find((t) => t.id === e.target.value);
                  if (a)
                    patch({
                      concept: a.id,
                      field: propsOf(m, a)[0]?.id ?? "field",
                      fn: "count",
                      numerator: undefined,
                      filters: [],
                      currency: undefined,
                      currencyField: undefined,
                      timeField: undefined,
                      scale: 0,
                    });
                }}
              >
                {types.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              聚合方式
              <select
                value={d.fn}
                onChange={(e) => {
                  const fn = e.target.value as Metric["fn"];
                  patch({
                    fn,
                    numerator: fn === "ratio" ? { field: d.field, op: "eq", value: "" } : undefined,
                    scale: ["count", "ratio"].includes(fn) ? 0 : d.scale,
                  });
                }}
              >
                <option value="sum">求和</option>
                <option value="avg">平均值</option>
                <option value="count">非空计数</option>
                <option value="ratio">条件占比</option>
              </select>
            </label>
            <label>
              字段
              <select value={d.field} onChange={(e) => patch({ field: e.target.value })}>
                {options}
              </select>
            </label>
            <label>
              日期字段
              <select
                value={d.timeField ?? ""}
                onChange={(e) => patch({ timeField: e.target.value || undefined })}
              >
                <option value="">不限日期</option>
                {options}
              </select>
            </label>
            <label>
              币种字段
              <select
                value={d.currencyField ?? ""}
                onChange={(e) =>
                  patch({ currencyField: e.target.value || undefined, currency: undefined })
                }
              >
                <option value="">无币种</option>
                {options}
              </select>
            </label>
            <label>
              限定币种
              <input
                disabled={!d.currencyField}
                value={d.currency ?? ""}
                onChange={(e) => patch({ currency: e.target.value })}
              />
            </label>
            <label>
              显示单位
              <input value={d.unit} onChange={(e) => patch({ unit: e.target.value })} />
            </label>
            <label>
              原始值小数位
              <input
                type="number"
                min={0}
                max={6}
                disabled={["ratio", "count"].includes(d.fn)}
                value={d.scale ?? 0}
                onChange={(e) => patch({ scale: Number(e.target.value) })}
              />
            </label>
            <label>
              业务定义
              <input
                value={d.description ?? ""}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </label>
          </div>
          {d.fn === "ratio" && (
            <div className="oq-bar">
              分子条件
              {condition(d.numerator ?? { field: d.field, op: "eq", value: "" }, (f) =>
                patch({ numerator: f }),
              )}
            </div>
          )}
          {d.filters?.map((f, i) => (
            <div className="oq-bar" key={String(i) + f.field}>
              共同条件
              {condition(f, (next) =>
                patch({ filters: d.filters?.map((x) => (x === f ? next : x)) }),
              )}
              <button
                type="button"
                title="移除条件"
                onClick={() => patch({ filters: d.filters?.filter((x) => x !== f) })}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          <p>{formula(m, d)}</p>
          <div className="oq-bar">
            <button
              type="button"
              className="outline"
              disabled={(d.filters?.length ?? 0) >= 8}
              onClick={() =>
                patch({ filters: [...(d.filters ?? []), { field: d.field, op: "eq", value: "" }] })
              }
            >
              <Plus size={15} />
              筛选条件
            </button>
            <button
              type="button"
              className="primary"
              onClick={async () => {
                warn("");
                set(undefined);
                try {
                  set(
                    await request<Answer>("metric-preview", {
                      id: info.model.id,
                      revision: info.model.revision,
                      draft: m,
                      intent: { metric: d.id },
                    }),
                  );
                } catch (e) {
                  warn((e as Error).message);
                }
              }}
            >
              <FlaskConical size={15} />
              草稿试算
            </button>
            <button
              type="button"
              onClick={() => {
                change({ ...m, measures: metrics.filter((x) => x !== d) });
                set(undefined);
              }}
            >
              <Trash2 size={15} />
              移除指标
            </button>
          </div>
          {preview && (
            <p role="status">
              试算 · {preview.value ?? preview.message} · {preview.count} 条记录
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
      <div className="oq-bar">
        <h3>两跳关系</h3>
        <button
          className="outline"
          type="button"
          disabled={m.relations.length < 2}
          onClick={() =>
            change({
              ...m,
              paths: [
                ...(m.paths ?? []),
                {
                  id: uid("path"),
                  label: "新路径",
                  first: m.relations[0].id,
                  second: m.relations[1].id,
                  reverseFirst: false,
                  reverseSecond: false,
                },
              ],
            })
          }
        >
          <Plus size={15} />
          新增路径
        </button>
      </div>
      {m.paths?.map((p) => (
        <div key={p.id} className="oq-bar">
          <input
            aria-label="路径名称"
            value={p.label}
            onChange={(e) =>
              change({
                ...m,
                paths: m.paths?.map((x) => (x === p ? { ...p, label: e.target.value } : x)),
              })
            }
          />
          {(["first", "second"] as const).map((k) => {
            const direction = k === "first" ? "reverseFirst" : "reverseSecond";
            return (
              <select
                key={k}
                aria-label={k === "first" ? "第一跳" : "第二跳"}
                value={(p[direction] ? "-" : "") + p[k]}
                onChange={(e) => {
                  const v = e.target.value;
                  change({
                    ...m,
                    paths: m.paths?.map((x) =>
                      x === p
                        ? { ...p, [k]: v.replace(/^-/, ""), [direction]: v.startsWith("-") }
                        : x,
                    ),
                  });
                }}
              >
                {directions.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            );
          })}
          <button
            type="button"
            title="移除路径"
            onClick={() => change({ ...m, paths: m.paths?.filter((x) => x !== p) })}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
    </fieldset>
  );
}
function FusionInfo({ data }: { data: NonNullable<Answer["fusion"]> }) {
  const names = (ids: string[]) =>
    ids
      .map((id) => (id === "workspace" ? "工作区" : data.sources.find((s) => s.id === id)?.name))
      .join("、");
  return (
    <div style={{ overflowWrap: "anywhere" }}>
      <strong>{data.workspace ? "工作区与外部 PostgreSQL" : "外部 PostgreSQL"} · 只读</strong>
      {data.sources.map((s) => (
        <p key={s.id}>
          {s.name} · {s.objects.join("、")} · {s.records} 条
        </p>
      ))}
      <p>
        按对象业务键去重后共 {data.unique} 条，重复 {data.duplicates} 条
      </p>
      {data.reconciliation && (
        <details>
          <summary>按业务键对账</summary>
          <small>缺少表示与所选来源的并集比较，站点范围不同也会造成差异。</small>
          {data.reconciliation.map((r) => (
            <p key={r.source + r.object}>
              {r.object} · {names([r.source])} · 已有 {r.present}，缺少 {r.missing}，独有{" "}
              {r.onlyHere}，共有 {r.shared}
            </p>
          ))}
        </details>
      )}
      {data.conflicts.map((x, i) => (
        <p key={i} role="alert">
          {x.object} · {x.fields.join("、")} 存在冲突 · {names(x.sources)}
        </p>
      ))}
    </div>
  );
}
function RecordDetails({
  info,
  record,
  graph,
}: {
  graph?: Props["graph"];
  info: Info;
  record: { id: string; head: string; label: string };
}) {
  const [verified, verify] = useState<Row>();
  const [details, setDetails] = useState<{ label: string; value: string }[]>();
  const [failure, warn] = useState(false);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    verify(undefined);
    setDetails(undefined);
    warn(false);
    if (!expanded) return;
    const ac = new AbortController();
    const model = info.history.find((v) => v.version === info.model.active)?.body;
    lookup(info, [record.id], ac.signal)
      .then(([row]) => {
        if (ac.signal.aborted) return;
        const owner = model?.concepts.find((c) => c.id === row?.concept);
        if (!row || row.head !== record.head || !owner || !model) {
          warn(true);
          return;
        }
        verify(row);
        setDetails(
          propsOf(model, owner).map((p) => ({
            label: p.label,
            value: String(row.values[p.id] ?? "未填写"),
          })),
        );
      })
      .catch(() => {
        if (!ac.signal.aborted) warn(true);
      });
    return () => ac.abort();
  }, [expanded, info, record.id, record.head]);
  return (
    <details onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>核对记录 · {record.label}</summary>
      {verified && graph && (
        <button type="button" onClick={() => graph(verified)}>
          在图谱中查看
        </button>
      )}
      {failure ? (
        <p role="alert">记录、版本或访问权限已变化，请重新查询。</p>
      ) : details ? (
        details.map((p) => (
          <p key={p.label} style={{ overflowWrap: "anywhere" }}>
            {p.label} · {p.value}
          </p>
        ))
      ) : (
        <p>正在核对当前记录…</p>
      )}
    </details>
  );
}
export function Questions(props: Props) {
  const { info } = props,
    { id, active } = info.model,
    m = info.history.find((x) => x.version === active)?.body;
  const [edit, toggle] = useState(!m),
    [advanced, configure] = useState<Partial<Intent>>({}),
    [history, remember] = useState<{ trace: string; signature: string; title: string }[]>([]),
    [parent, focus] = useState(""),
    [external, selectExternal] = useState<string[]>([]),
    [workspace, setWorkspace] = useState(true),
    [follow, setFollow] = useState(""),
    [assist, setAssist] = useState(false),
    [question, type] = useState(""),
    [metric, choose] = useState(""),
    [root, locate] = useState(props.initialRoot ?? ""),
    [month, date] = useState(""),
    [group, by] = useState(""),
    [path, via] = useState(""),
    [evidence, include] = useState(!!props.initialRoot);
  const [field, filter] = useState(""),
    [value, match] = useState(""),
    [plan, stage] = useState<Plan>(),
    [answer, show] = useState<Reply>(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const [catalog, list] = useState<Catalog>(),
    [expected, expect] = useState(""),
    [test, note] = useState(""),
    [quote, read] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    setAssist(false);
    selectExternal([]);
    setWorkspace(true);
    list(undefined);
    if (active)
      request<Catalog>("query-catalog", { id })
        .then(list)
        .catch((e) => warn(e.message));
    return () => controller.current?.abort();
  }, [id, active]);
  const fields = m?.concepts.flatMap((c) =>
    c.props.map((p) => (
      <option key={p.id} value={p.id}>
        {c.label} · {p.label}
      </option>
    )),
  );
  const clear = () => {
    setFollow("");
    focus("");
    stage(undefined);
    show(undefined);
    warn("");
    read("");
    note("");
    expect("");
  };
  const send = async (action: string, params: object) => {
    const ac = new AbortController();
    controller.current = ac;
    wait(true);
    warn("");
    try {
      return await request<Reply>(action, { id, ...params }, ac.signal);
    } catch (e) {
      warn(ac.signal.aborted ? "查询已取消" : (e as Error).message);
    } finally {
      wait(false);
    }
  };
  const planQuery = async (selected = root, offset = 0) => {
    clear();
    const r = await send("query-plan", {
      question: advanced.analysis || advanced.hops ? "" : question,
      federation: external.length ? { workspace, sources: external } : undefined,
      assist:
        !advanced.analysis && !advanced.hops && assist && catalog?.parserModel ? true : undefined,
      intent: {
        metric: metric || undefined,
        root: selected || undefined,
        path: path || undefined,
        group: group || undefined,
        month: month || undefined,
        evidence,
        filters: field && value ? [{ field, value }] : [],
        offset,
        ...advanced,
      },
    });
    if (r?.signature) stage(r as Plan);
    else show(r);
  };
  const run = async () => {
    if (!plan) return;
    const result = await send("query-execute", { trace: plan.trace, signature: plan.signature });
    if (
      result &&
      (result.trace !== plan.trace ||
        result.version !== plan.version ||
        result.compiledHash !== plan.compiledHash ||
        result.engine !== plan.engine ||
        result.planHash !== plan.planHash)
    ) {
      warn("执行回执与计划不一致，请重新规划");
    } else {
      show(result);
      if (result?.trace && result.signature && ["answered", "partial"].includes(result.status)) {
        const item = {
          trace: result.trace,
          signature: result.signature,
          title:
            plan.compiled.steps
              .map((s) => s.description)
              .join(" · ")
              .slice(0, 80) +
            " " +
            plan.compiled.parameters.map((p) => p.value).join(" "),
        };
        remember((list) => [item, ...list].slice(0, 20));
        focus("");
      }
    }
    stage(undefined);
  };
  const cert = async () => {
    try {
      const result = await request<{ passed: boolean }>("metric-certify", {
        id,
        trace: answer?.trace,
        signature: answer?.signature,
        expected: Number(expected),
      });
      note(result.passed ? "样例认证通过" : "预期值不符，认证未通过");
      list(await request<Catalog>("query-catalog", { id }));
    } catch (e) {
      warn((e as Error).message);
    }
  };
  async function verifyCitation(candidate: string) {
    const fresh = await send("query-ask", { intent: { candidate, evidence: true } });
    const expected = answer?.citations?.find((c) => c.candidate === candidate);
    const found = fresh?.citations?.find((c) => c.candidate === candidate);
    if (
      !expected ||
      !found ||
      fresh?.version !== answer?.version ||
      found.hash !== expected.hash ||
      found.source !== expected.source ||
      found.revision !== expected.revision ||
      found.start !== expected.start ||
      found.end !== expected.end ||
      found.assertion !== expected.assertion ||
      found.conflict !== expected.conflict ||
      found.subject !== expected.subject ||
      found.predicate !== expected.predicate ||
      found.object !== expected.object
    ) {
      warn("证据已失效，请重新查询");
      return;
    }
    return found;
  }
  async function citationToGraph(candidate: string, rowId: string) {
    const found = await verifyCitation(candidate);
    if (!found || !props.graph) return;
    const [fresh] = await lookup(info, [rowId]);
    if (!fresh || ![found.subject, found.object].includes(fresh.id)) {
      warn("证据关系已变化或记录已无权访问，请重新查询");
      return;
    }
    props.graph(fresh);
  }
  const metricDef = m?.measures?.find((d) => d.id === answer?.plan?.metric);
  return (
    <section className="on-content oq">
      <div className="oq-bar">
        <h2>指标与问答</h2>
        <div className="on-spacer" />
        <button
          type="button"
          disabled={!active || busy}
          className={!edit ? "active" : ""}
          onClick={() => toggle(false)}
        >
          <Search size={16} />
          查询 v{active}
        </button>
        <button
          type="button"
          disabled={busy}
          className={edit ? "active" : ""}
          onClick={() => toggle(true)}
        >
          <SlidersHorizontal size={16} />
          编辑草稿
        </button>
      </div>
      {edit ? (
        <RuleEditor {...props} />
      ) : (
        m && (
          <div className="oq-grid">
            <div>
              <fieldset disabled={busy} onChange={clear}>
                <label>
                  业务问题
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={question}
                    onChange={(e) => {
                      type(e.target.value);
                      setAssist(false);
                    }}
                  />
                </label>
                {catalog?.parserModel && (
                  <label className="on-check">
                    <input
                      type="checkbox"
                      checked={assist}
                      disabled={!question.trim()}
                      onChange={(e) => setAssist(e.target.checked)}
                    />
                    使用本机 AI 理解本次问题（{catalog.parserModel}），仅发送问题和已发布的候选术语
                  </label>
                )}
                {!!catalog?.external?.length && (
                  <details>
                    <summary>
                      查询数据来源 · {external.length ? external.length + " 个外部来源" : "工作区"}
                    </summary>
                    {catalog.external.map((s) => (
                      <label key={s.id} className="on-check">
                        <input
                          type="checkbox"
                          checked={external.includes(s.id)}
                          disabled={!external.includes(s.id) && external.length >= 3}
                          onChange={(e) =>
                            selectExternal(
                              e.target.checked
                                ? [...external, s.id]
                                : external.filter((x) => x !== s.id),
                            )
                          }
                        />
                        {s.name} · {s.objects.join("、")}
                      </label>
                    ))}
                    {!!external.length && (
                      <label className="on-check">
                        <input
                          type="checkbox"
                          checked={workspace}
                          onChange={(e) => setWorkspace(e.target.checked)}
                        />
                        合并工作区记录
                      </label>
                    )}
                    <small>按已发布的业务键合并，冲突时停止汇总。外部记录只在查询期间读取。</small>
                  </details>
                )}
                <AnalysisControls
                  model={m}
                  root={info.live.rows.find((r) => r.id === root)?.concept}
                  update={configure}
                />
                <div className="oq-form">
                  <label>
                    指标
                    <select value={metric} onChange={(e) => choose(e.target.value)}>
                      <option value="">自动识别</option>
                      {m.measures?.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    统计月份
                    <input type="month" value={month} onChange={(e) => date(e.target.value)} />
                  </label>
                  {info.live.counts ? (
                    <InstancePicker
                      info={info}
                      label="起点实例"
                      ids={root ? [root] : []}
                      onChange={(ids) => {
                        locate(ids[0] ?? "");
                        clear();
                      }}
                    />
                  ) : (
                    <label>
                      起点实例
                      <select value={root} onChange={(e) => locate(e.target.value)}>
                        <option value="">不限</option>
                        {info.live.rows.map((r) => (
                          <option key={r.id} value={r.id}>
                            {reference(m, r).label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    已发布路径
                    <select value={path} onChange={(e) => via(e.target.value)}>
                      <option value="">自动</option>
                      {m.paths?.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    分组字段
                    <select value={group} onChange={(e) => by(e.target.value)}>
                      <option value="">不分组</option>
                      {fields}
                    </select>
                  </label>
                  <label>
                    筛选属性
                    <select value={field} onChange={(e) => filter(e.target.value)}>
                      <option value="">不限</option>
                      {fields}
                    </select>
                  </label>
                  {field && (
                    <label>
                      筛选值
                      <input value={value} onChange={(e) => match(e.target.value)} />
                    </label>
                  )}
                </div>
                <div className="oq-bar">
                  <label className="on-check">
                    <input
                      type="checkbox"
                      checked={evidence}
                      onChange={(e) => include(e.target.checked)}
                    />
                    核验文档证据
                  </label>
                  <div className="on-spacer" />
                  <button
                    type="button"
                    className="primary"
                    disabled={
                      advanced.analysis
                        ? !advanced.analysis.from ||
                          !advanced.analysis.to ||
                          advanced.filters?.some((f) => !f.value)
                        : advanced.hops
                          ? !root || !advanced.hops.length
                          : !!field && !value
                    }
                    onClick={() => planQuery()}
                  >
                    <Search size={15} />
                    生成计划
                  </button>
                </div>
              </fieldset>
              {plan && (
                <div className="oq-block">
                  <h3>只读计划 · v{plan.version}</h3>
                  {plan.compiled.federation && <FusionInfo data={plan.compiled.federation} />}
                  <p>
                    问题解析 ·{" "}
                    {plan.modelCalls
                      ? "Ollama " + plan.parser + " · " + plan.matched
                      : plan.parser === "follow-up"
                        ? "沿用上次查询并核实变更"
                        : "本地规则"}
                  </p>
                  <p>
                    Text to QL ·{" "}
                    {plan.engine === "postgres" ? "PostgreSQL 指标聚合" : "本体查询引擎"}
                    {plan.plan.evidence ? " · 核验已批准文档证据" : ""}
                  </p>
                  <ol aria-label="只读执行步骤">
                    {plan.compiled.steps.map((s) => (
                      <li key={s.operation}>{s.description}</li>
                    ))}
                  </ol>
                  {plan.compiled.graph && (
                    <small>
                      关系范围 · 最多 {plan.compiled.graph.depth} 跳 · 最多{" "}
                      {plan.compiled.graph.edges} 条边 · 最多 {plan.compiled.graph.visits} 次访问
                    </small>
                  )}
                  {plan.compiled.parameters.map((p, i) => (
                    <p key={p.label + i}>
                      {p.label} · {p.value}
                    </p>
                  ))}
                  <details>
                    <summary>查看结构化查询计划</summary>
                    <pre className="oq-intent">
                      {JSON.stringify({ intent: plan.plan, ...plan.compiled }, null, 2)}
                    </pre>
                    <small style={{ overflowWrap: "anywhere" }}>计划摘要 {plan.planHash}</small>
                    <p style={{ overflowWrap: "anywhere" }}>编译摘要 {plan.compiledHash}</p>
                  </details>
                  <small>
                    有效至 {new Date(plan.expires).toLocaleTimeString()} · {plan.trace}
                  </small>
                  <div className="oq-bar">
                    <button className="primary" type="button" disabled={busy} onClick={run}>
                      <Play size={15} />
                      执行计划
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        controller.current?.abort();
                        stage(undefined);
                        await request("query-cancel", { id, trace: plan.trace }).catch(
                          () => undefined,
                        );
                        warn("查询已取消");
                      }}
                    >
                      <Square size={14} />
                      取消
                    </button>
                  </div>
                </div>
              )}
              {error && <p role="alert">{error}</p>}
              {answer && (
                <div className="oq-block" aria-live="polite">
                  <span className="on-badge">{status[answer.status]}</span>{" "}
                  <strong>{answer.message}</strong>
                  {answer.analysis && (
                    <AnalysisView
                      analysis={answer.analysis}
                      version={answer.version}
                      onDrill={async (metric, month, key) => {
                        if (!answer.plan?.analysis) return;
                        const filters = answer.plan.filters;
                        const pinned = !!key && !!answer.plan.group;
                        const baseFilters = answer.plan.analysis.pinGroup
                          ? filters.slice(0, -1)
                          : filters;
                        const limit = pinned
                          ? key
                          : answer.plan.analysis.pinGroup
                            ? filters.at(-1)?.value
                            : undefined;
                        const intent: Intent = {
                          ...answer.plan,
                          metric,
                          month,
                          analysis: undefined,
                          offset: 0,
                          filters:
                            limit && answer.plan.group
                              ? [...baseFilters, { field: answer.plan.group, value: limit }]
                              : baseFilters,
                        };
                        if (limit || answer.plan.analysis.logic === "any") {
                          intent.month = undefined;
                          intent.analysis = {
                            ...answer.plan.analysis,
                            from: month,
                            to: month,
                            metrics: [metric],
                            pinGroup: !!limit,
                          };
                        }
                        const r = await send("query-plan", {
                          intent,
                          federation: answer.fusion
                            ? {
                                workspace: answer.fusion.workspace,
                                sources: answer.fusion.sources.map((s) => s.id),
                              }
                            : undefined,
                        });
                        if (r?.signature) {
                          clear();
                          stage(r as Plan);
                        } else if (r) warn(r.message);
                      }}
                    />
                  )}
                  {answer.fusion && <FusionInfo data={answer.fusion} />}
                  {!!answer.modelCalls && (
                    <p>
                      问题解析 · Ollama {answer.parser} · {answer.modelCalls} 次
                    </p>
                  )}
                  {answer.plan?.evidence && answer.citations && (
                    <div className="oq-evidence-count">
                      已核验的文档引用 {answer.citations.length} 条
                      {answer.count === 0 &&
                        answer.citations.length > 0 &&
                        " · 对应事实来自文档，业务表中暂无直接关联"}
                    </div>
                  )}
                  {answer.engine && (
                    <p>
                      执行引擎 ·{" "}
                      {answer.engine === "postgres" ? "PostgreSQL 指标聚合" : "本体查询引擎"}
                    </p>
                  )}
                  {answer.receipt && (
                    <details style={{ overflowWrap: "anywhere" }}>
                      <summary>
                        执行回执 · v{answer.version} · {answer.elapsed} 毫秒
                      </summary>
                      {answer.cost && (
                        <p>
                          规划 {answer.cost.planningMs} 毫秒 · 模型调用 {answer.cost.modelCalls} 次
                          · 外部来源 {answer.cost.sources} 个 · 快照 {answer.cost.externalRows} 条 ·
                          合并重复 {answer.cost.duplicates} 条
                        </p>
                      )}
                      <p>
                        返回 {answer.receipt.returned} 条记录 · {answer.receipt.paths} 条关系路径 ·{" "}
                        {answer.receipt.citations} 条引用 · {answer.receipt.groups} 个分组
                        {answer.receipt.truncated ? " · 结果已截断" : ""}
                      </p>
                      <p>查询编号 {answer.trace}</p>
                      <p>编译摘要 {answer.compiledHash}</p>
                    </details>
                  )}
                  {typeof answer.value === "number" && (
                    <div className="oq-value">
                      {metricDef?.fn === "ratio"
                        ? (answer.value * 100).toFixed(2) + "%"
                        : answer.value.toLocaleString("zh-CN", {
                            minimumFractionDigits: metricDef?.scale ?? 0,
                            maximumFractionDigits: 8,
                          }) +
                          " " +
                          (answer.unit ?? "")}{" "}
                      <small>
                        {answer.denominator !== undefined
                          ? answer.numerator + " / " + answer.denominator
                          : answer.count + " 条记录"}
                      </small>
                    </div>
                  )}
                  <p>{answer.formula}</p>
                  {answer.options?.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => {
                        locate(o.id);
                        planQuery(o.id);
                      }}
                    >
                      {o.label}
                      <ArrowRight size={14} />
                    </button>
                  ))}
                  {answer.groups?.map((g) => (
                    <p key={g.key}>
                      {g.key} · {g.value ?? "未知"} · {g.count} 条
                    </p>
                  ))}
                  {answer.records?.length ? (
                    <details open>
                      <summary>参与记录 · {answer.count}</summary>
                      {answer.records.map((r) => (
                        <div key={r.id}>
                          {r.label}　<small>{r.head}</small>
                          {answer.origins?.[r.id] && (
                            <small>
                              {" "}
                              ·{" "}
                              {answer.origins[r.id]
                                .map((id) =>
                                  id === "workspace"
                                    ? "工作区"
                                    : answer.fusion?.sources.find((s) => s.id === id)?.name,
                                )
                                .join("、")}
                            </small>
                          )}
                          {(!answer.fusion || answer.origins?.[r.id]?.includes("workspace")) && (
                            <RecordDetails
                              graph={props.graph}
                              key={answer.trace + r.id}
                              info={info}
                              record={r}
                            />
                          )}
                        </div>
                      ))}
                    </details>
                  ) : null}
                  {(answer.count ?? 0) > (answer.plan?.offset ?? 0) + 100 && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!answer.plan) return;
                        const r = await send("query-plan", {
                          intent: { ...answer.plan, offset: answer.plan.offset + 100 },
                          federation: answer.fusion
                            ? {
                                workspace: answer.fusion.workspace,
                                sources: answer.fusion.sources.map((s) => s.id),
                              }
                            : undefined,
                        });
                        if (r?.signature) {
                          clear();
                          stage(r as Plan);
                        } else if (r) warn(r.message);
                      }}
                    >
                      下一页
                    </button>
                  )}
                  {answer.paths?.length ? (
                    <details open>
                      <summary>关系依据</summary>
                      {answer.paths.map((p) => (
                        <div key={p.map((x) => x.relation + x.from.id + x.to.id).join("/")}>
                          {p[0].from.label}
                          {p.map((x) => " → " + x.via + " → " + x.to.label)}
                          {!answer.fusion &&
                            p.map((edge, i) => (
                              <RecordDetails
                                graph={props.graph}
                                key={edge.to.id + i}
                                info={info}
                                record={edge.to}
                              />
                            ))}
                        </div>
                      ))}
                    </details>
                  ) : null}
                  {answer.truncated && <small>仅展示部分结果</small>}
                  {answer.citations?.map((x) => (
                    <div key={x.candidate}>
                      <button
                        type="button"
                        className="outline"
                        disabled={busy}
                        onClick={async () => {
                          read("");
                          const found = await verifyCitation(x.candidate);
                          if (!found) return;
                          read(
                            "修订 " +
                              found.revision +
                              " · " +
                              found.document +
                              " / " +
                              found.chunk +
                              " [" +
                              found.start +
                              ", " +
                              found.end +
                              ") · " +
                              found.text,
                          );
                        }}
                      >
                        <BookOpen size={15} />
                        {x.claim} {x.conflict ? "· 存在相反证据" : "· 回查原文"}
                      </button>
                      {props.graph && (
                        <div className="on-line">
                          <button
                            type="button"
                            className="outline"
                            disabled={busy}
                            onClick={() => void citationToGraph(x.candidate, x.subject)}
                          >
                            查看证据主体
                          </button>
                          <button
                            type="button"
                            className="outline"
                            disabled={busy}
                            onClick={() => void citationToGraph(x.candidate, x.object)}
                          >
                            查看证据对象
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {quote && <blockquote>{quote}</blockquote>}
                  {answer.trace &&
                    answer.signature &&
                    ["answered", "partial"].includes(answer.status) &&
                    !answer.plan?.term && (
                      <div className="oq-bar">
                        <label>
                          基于此结果追问
                          <input
                            value={follow}
                            maxLength={500}
                            disabled={busy}
                            placeholder="例如按行号分组、12月呢、补充证据"
                            onChange={(e) => setFollow(e.target.value)}
                          />
                        </label>
                        {history.length > 1 && (
                          <label>
                            追问起点
                            <select value={parent} onChange={(e) => focus(e.target.value)}>
                              <option value="">当前结果</option>
                              {history.slice(1).map((h, i) => (
                                <option key={h.trace} value={h.trace}>
                                  前 {i + 1} 轮 · {h.title}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <button
                          type="button"
                          disabled={busy || !follow.trim()}
                          onClick={async () => {
                            const previous = history.find((h) => h.trace === parent) ?? answer;
                            const r = await send("query-plan", {
                              question: follow,
                              previous: { trace: previous.trace, signature: previous.signature },
                            });
                            if (r?.signature) {
                              clear();
                              stage(r as Plan);
                              setAssist(false);
                            } else if (r) warn(r.message);
                          }}
                        >
                          生成追问计划
                        </button>
                      </div>
                    )}
                  {!answer.fusion &&
                    typeof answer.value === "number" &&
                    answer.status === "answered" && (
                      <div className="oq-bar">
                        <label>
                          样例预期值{metricDef?.fn === "ratio" ? "（0 至 1）" : ""}
                          <input
                            type="number"
                            value={expected}
                            onChange={(e) => expect(e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="outline"
                          disabled={!expected}
                          onClick={cert}
                        >
                          <Check size={15} />
                          认证样例
                        </button>
                        {test}
                      </div>
                    )}
                  <small>
                    v{answer.version} · {answer.trace}{" "}
                    {answer.elapsed !== undefined && " · " + answer.elapsed + " ms"}{" "}
                    {answer.readAt && new Date(answer.readAt).toLocaleString()}
                  </small>
                </div>
              )}
            </div>
            <aside>
              <h3>已发布指标</h3>
              {catalog?.metrics.map((x) => (
                <div key={x.id} className="oq-block">
                  <strong>{x.label}</strong> <small>{x.certified ? "样例已认证" : "待认证"}</small>
                  <p>{x.formula}</p>
                  {x.test && <small>试算 {x.test}</small>}
                </div>
              ))}
              <h3>可用路径</h3>
              {m.paths?.map((p) => (
                <p key={p.id}>{p.label}</p>
              ))}
              <small>本体 ID · {id}</small>
            </aside>
          </div>
        )
      )}
    </section>
  );
}
