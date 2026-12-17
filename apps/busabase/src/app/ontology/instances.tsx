"use client";
import {
  idsOf,
  initialValue,
  measure,
  propsOf,
  type Row,
  traverse,
} from "busabase-core/ontology/model";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Destination } from "./explorer";
import { AppViews, loadView } from "./app-views";
import type { SavedView } from "busabase-core/ontology/explorer";
import type { Info } from "./client";
import { InstancePicker, useGraph, usePage } from "./instance-picker";
export function Instances({
  info,
  readOnly = false,
  run,
  app,
}: {
  app?: Destination & { scope: string };
  readOnly?: boolean;
  info: Info;
  run: (action: string, params: object) => Promise<boolean>;
}) {
  const m = info.history.find((h) => h.version === info.model.active)?.body;
  const initial = app?.initial?.row;
  const start =
    m?.concepts.find((c) => !c.abstract && c.id === app?.initial?.concept)?.id ??
    m?.concepts.find((c) => !c.abstract)?.id ??
    "";
  const [type, setType] = useState(start),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState(initial?.id ?? ""),
    [search, setSearch] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>(initial?.values ?? {}),
    [depth, setDepth] = useState(1),
    [key, setKey] = useState("");
  const [focused, focus] = useState<Row | undefined>(initial);
  const [configured, configure] = useState<SavedView>();
  const view =
    app && m && type
      ? configured?.concept === type
        ? configured
        : loadView(app.scope, info.model.active, m, type)
      : undefined;
  const paged = !!info.live.counts;
  const concept = type || m?.concepts.find((c) => !c.abstract)?.id || "";
  const { data, error } = usePage(info, concept, search, page);
  const graph = useGraph(info, concept, selected, depth);
  const rows = paged ? (data?.rows ?? []) : info.live.rows;
  if (!m?.concepts.some((c) => !c.abstract))
    return (
      <div className="on-empty">
        <h3>尚无可用数据表</h3>
        <p>请在「数据映射」中绑定或生成表，然后提交审阅并发布。</p>
      </div>
    );
  const types = m.concepts.filter((c) => !c.abstract);
  const c = types.find((x) => x.id === type) || types[0],
    props = propsOf(m, c);
  const columns = view ? props.filter((p) => view.columns.includes(p.id)) : props;
  const current = paged
    ? focused?.id === selected
      ? focused
      : undefined
    : rows.find((r) => r.id === selected);
  const list = paged
    ? rows
    : rows.filter(
        (x) =>
          x.concept === c.id &&
          Object.values(x.values).join(" ").toLowerCase().includes(search.toLowerCase()),
      );
  const total = paged ? (data?.total ?? 0) : list.length;
  const offset = paged ? (data?.offset ?? 0) : page * 50;
  const expand = paged
    ? (graph.data ?? { steps: [], truncated: false })
    : traverse(m, rows, selected, depth);
  const show = (r: Row) => {
    const x = m.concepts.find((c) => c.id === r.concept)!;
    return (
      x.label +
      " · " +
      propsOf(m, x)
        .filter((p) => p.key)
        .map((p) => String(r.values[p.id]))
        .join(" / ")
    );
  };
  function open(r: Row) {
    focus(r);
    setType(r.concept);
    if (!paged || r.concept !== c.id) {
      setPage(0);
      setSearch("");
    }
    setSelected(r.id);
    setValues(r.values);
  }
  const visible = paged ? list : list.slice(offset, offset + 50);
  const base = info.sources.find((s) => s.id === c.base);
  const payload = {
    row: current?.id,
    head: current?.head,
    concept: c.id,
    version: info.model.active,
  };
  return (
    <div className={app ? "on-content ov-app" : "on-content"}>
      <div className="on-heading">
        <div>
          <h2>{app ? info.name + " · 业务应用" : "实例探索"}</h2>
          <p>使用发布版本 v{info.model.active} · 点击记录查看正反向关系</p>
          {paged && <small>服务端分页 · 筛选覆盖全部记录 · 实时预览未执行全表约束校验</small>}
        </div>
        <input
          placeholder="搜索当前表"
          maxLength={160}
          value={search}
          onChange={(e) => {
            setPage(0);
            setSearch(e.target.value);
          }}
        />
        {base && (
          <a href={"/dashboard/local/base/" + base.slug} target="_blank" rel="noreferrer">
            原表 ↗
          </a>
        )}
        <button
          type="button"
          className="primary"
          disabled={readOnly}
          onClick={() => {
            setSelected("new");
            setKey(crypto.randomUUID());
            setValues(
              Object.fromEntries(
                props.map((p) => [p.id, initialValue(p) ?? (p.kind === "checkbox" ? false : null)]),
              ),
            );
          }}
        >
          <Plus size={16} />
          新增实例
        </button>
      </div>
      {info.live.issues.map((x) => (
        <div className="on-alert" key={x.at + x.code + x.message}>
          {x.message}
        </div>
      ))}
      <div className="on-line on-types">
        {types.map((x) => (
          <button
            type="button"
            key={x.id}
            className={c === x ? "current" : ""}
            onClick={() => {
              setType(x.id);
              setPage(0);
              setSelected("");
              setSearch("");
            }}
          >
            {x.label} · {info.live.counts?.[x.id] ?? rows.filter((r) => r.concept === x.id).length}
          </button>
        ))}
      </div>
      {app && view && (
        <AppViews key={c.id} info={info} scope={app.scope} view={view} update={configure} />
      )}
      <div className={app ? "ov-metrics" : undefined}>
        {m.measures
          ?.filter((d) => d.concept === c.id && (!view || view.metrics.includes(d.id)))
          .map((d) => (
            <div className="on-card on-line" key={d.id}>
              <strong>{d.label}</strong>{" "}
              {info.live.issues.length
                ? "数据异常，暂停计算"
                : paged && !data
                  ? "—"
                  : paged && !Object.hasOwn(data?.metrics ?? {}, d.id)
                    ? "请在指标与问答中查询完整口径"
                    : ((paged ? data?.metrics[d.id] : measure(d, list))?.toLocaleString("zh-CN", {
                        style: d.fn === "ratio" ? "percent" : "decimal",
                        maximumFractionDigits: 8,
                      }) ?? "无数据") +
                      " " +
                      (d.fn === "ratio" ? "" : d.unit)}
              <small>按当前筛选 · {total} 条记录</small>
            </div>
          ))}
      </div>
      <div className="on-split">
        <div className="on-card on-table">
          {view?.style === "cards" ? (
            <div className="ov-cards">
              {visible.map((r) => (
                <button
                  type="button"
                  className={r.id === selected ? "current" : ""}
                  key={r.id}
                  onClick={() => open(r)}
                >
                  {columns.map((p) => (
                    <span key={p.id}>
                      <small>{p.label}</small> {String(r.values[p.id] ?? "—")} {p.unit}
                    </span>
                  ))}
                </button>
              ))}
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  {columns.map((p) => (
                    <th key={p.id}>
                      {p.label} {p.unit}
                    </th>
                  ))}
                  <th>关系</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr
                    key={r.id}
                    className={current?.id === r.id ? "current" : ""}
                    onClick={() => open(r)}
                  >
                    {columns.map((p) => (
                      <td key={p.id}>{String(r.values[p.id] ?? "—")}</td>
                    ))}
                    <td>
                      <button type="button" onClick={() => open(r)}>
                        查看 <ArrowRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {total > 50 && (
            <div className="on-line">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setPage(offset / 50 - 1)}
              >
                上一页
              </button>
              {offset / 50 + 1} / {Math.ceil(total / 50)}
              <button
                type="button"
                disabled={offset + 50 >= total}
                onClick={() => setPage(offset / 50 + 1)}
              >
                下一页
              </button>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {paged && !data && !error && <p>正在读取当前页…</p>}
          {(!paged || data) && !list.length && (
            <div className="on-empty">
              <p>暂无匹配的{c.label}记录</p>
            </div>
          )}
        </div>
        {selected && (
          <div className="on-card">
            <h3>
              {readOnly ? "查看" : current ? "编辑" : "新增"}
              {c.label}
            </h3>
            {app && current && (
              <button type="button" onClick={() => app.navigate(8, c.id, current)}>
                查看关系图谱
              </button>
            )}
            <fieldset disabled={readOnly}>
              {props.map((p) => (
                <label htmlFor={"instance-" + p.id} key={p.id}>
                  {p.label}
                  {p.unit && " (" + p.unit + ")"}
                  {(p.required || p.key) && " *"}
                  {p.kind === "select" ? (
                    <select
                      id={"instance-" + p.id}
                      aria-label={p.label + (p.required || p.key ? " *" : "")}
                      value={String(values[p.id] ?? "")}
                      onChange={(e) => setValues({ ...values, [p.id]: e.target.value || null })}
                    >
                      <option value="">请选择</option>
                      {p.choices.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  ) : p.kind === "checkbox" ? (
                    <input
                      id={"instance-" + p.id}
                      type="checkbox"
                      checked={!!values[p.id]}
                      onChange={(e) => setValues({ ...values, [p.id]: e.target.checked })}
                    />
                  ) : (
                    <input
                      id={"instance-" + p.id}
                      type={p.kind}
                      value={String(values[p.id] ?? "")}
                      onChange={(e) =>
                        setValues({
                          ...values,
                          [p.id]:
                            e.target.value === ""
                              ? null
                              : p.kind === "number"
                                ? Number(e.target.value)
                                : e.target.value,
                        })
                      }
                    />
                  )}
                </label>
              ))}
              {m.relations
                .filter((r) => r.from === c.id)
                .map((r) =>
                  paged ? (
                    <InstancePicker
                      key={r.id + "-" + selected}
                      info={info}
                      label={r.label + (r.min ? " *" : "")}
                      target={r.to}
                      ids={idsOf(values[r.id])}
                      many={r.many}
                      onChange={(ids) =>
                        setValues({ ...values, [r.id]: r.many ? ids : (ids[0] ?? null) })
                      }
                    />
                  ) : (
                    <label key={r.id}>
                      {r.label}
                      {!!r.min && " *"}
                      <select
                        aria-label={r.label + (r.min ? " *" : "")}
                        multiple={r.many}
                        value={r.many ? idsOf(values[r.id]) : String(values[r.id] ?? "")}
                        onChange={(e) =>
                          setValues({
                            ...values,
                            [r.id]: r.many
                              ? [...e.target.selectedOptions].map((o) => o.value)
                              : e.target.value || null,
                          })
                        }
                      >
                        {!r.many && <option value="">请选择</option>}
                        {rows
                          .filter((x) => x.concept === r.to)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {show(x)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ),
                )}
            </fieldset>
            <div className="on-line">
              <button
                disabled={readOnly}
                type="button"
                className="primary"
                onClick={async () => {
                  if (await run("write", { ...payload, values, key: current ? undefined : key }))
                    setSelected("");
                }}
              >
                保存实例
              </button>
              <button type="button" onClick={() => setSelected("")}>
                取消
              </button>
              {current && (
                <button
                  type="button"
                  title="归档记录"
                  disabled={readOnly}
                  onClick={async () => {
                    if (confirm("将记录移至回收站？") && (await run("delete", payload)))
                      setSelected("");
                  }}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
            {current && (
              <>
                <div className="on-section">
                  <strong>{app ? "关联明细" : "关联路径"}</strong>
                  <select value={depth} onChange={(e) => setDepth(+e.target.value)}>
                    {[1, 2, 3].map((i) => (
                      <option key={i} value={i}>
                        {i} 跳
                      </option>
                    ))}
                  </select>
                </div>
                {expand.steps.map((s) => {
                  const row = (graph.data?.rows ?? rows).find((x) => x.id === s.id)!;
                  return (
                    <button type="button" className="on-path" key={s.id} onClick={() => open(row)}>
                      {s.level} · {s.via} → {show(row)}
                      {app && (
                        <small>
                          {propsOf(m, m.concepts.find((x) => x.id === row.concept)!)
                            .filter((p) => !p.key)
                            .slice(0, 3)
                            .map((p) => p.label + " " + String(row.values[p.id] ?? "—"))
                            .join(" · ")}
                        </small>
                      )}
                    </button>
                  );
                })}
                {graph.error && <p role="alert">{graph.error}</p>}
                {paged && !graph.data && !graph.error && <p>正在读取关联路径…</p>}
                {(!paged || graph.data) && !expand.steps.length && <p>没有关联记录</p>}
                {expand.truncated && <p>已达到 200 个节点或 500 次关系遍历上限</p>}
                <p className="on-hint">记录版本 {current.head}</p>
                {current.cr && (
                  <a href={"/dashboard/local/inbox/" + current.cr} target="_blank" rel="noreferrer">
                    查看变更请求 ↗
                  </a>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
