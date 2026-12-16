"use client";
import {
  type Concept,
  type Model,
  type Prop,
  propsOf,
  type Relation,
  type Row,
  type Source,
  uid,
} from "busabase-core/ontology/model";
import { ArrowRightLeft, Box, ChevronRight, Database, KeyRound, Plus, Trash2 } from "lucide-react";
import { Canvas } from "./canvas";
import { MappingPreview } from "./mapping-preview";
import { concept, kinds, prop } from "./templates";

type Props = {
  m: Model;
  scope: string;
  selected: string;
  pick: (id: string) => void;
  connect: (from: string, to: string) => void;
  change: (draft: Model) => void;
  locked: boolean;
};
export function Designer({ m, scope, selected, pick, connect, change, locked }: Props) {
  const c = m.concepts.find((a) => a.id === selected);
  const r = m.relations.find((a) => a.id === selected);
  const add = () => {
    const n = concept("对象 " + (m.concepts.length + 1));
    change({ ...m, concepts: [...m.concepts, n] });
    pick(n.id);
  };
  const types = m.concepts.filter((x) => !x.abstract);
  function update(patch: Partial<Concept>) {
    change({ ...m, concepts: m.concepts.map((x) => (x === c ? { ...x, ...patch } : x)) });
  }
  function updateRel(patch: Partial<Relation>) {
    change({ ...m, relations: m.relations.map((x) => (x === r ? { ...x, ...patch } : x)) });
  }
  const check = (label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="on-check">
      <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
  return (
    <div className="on-board">
      <aside className="on-tree">
        <div className="on-section">
          <strong>对象类型 · {m.concepts.length}</strong>
          <button
            type="button"
            disabled={locked}
            title="添加对象"
            aria-label="添加对象"
            onClick={add}
          >
            <Plus size={16} />
          </button>
        </div>
        {m.concepts.map((x) => (
          <button
            type="button"
            key={x.id}
            className={x === c ? "current" : ""}
            onClick={() => pick(x.id)}
          >
            <Box size={16} />
            {x.label}
            <small>{x.props.length}</small>
          </button>
        ))}
        <div className="on-section">
          <strong>关系 · {m.relations.length}</strong>
          <button
            type="button"
            disabled={locked || !types.length}
            title="添加关系"
            aria-label="添加关系"
            onClick={() => connect(types[0].id, (types[1] || types[0]).id)}
          >
            <Plus size={16} />
          </button>
        </div>
        {m.relations.map((x) => (
          <button
            type="button"
            key={x.id}
            className={x === r ? "current" : ""}
            onClick={() => pick(x.id)}
          >
            <ArrowRightLeft size={15} />
            {x.label}
          </button>
        ))}
        <p className="on-hint">
          点击对象编辑属性，拖动右侧圆点到另一对象建立关系。也可使用列表中的加号。
        </p>
      </aside>
      {m.concepts.length ? (
        <Canvas
          scope={scope}
          current={selected}
          select={pick}
          model={m}
          connect={connect}
          locked={locked}
        />
      ) : (
        <div className="on-empty">
          <Box />
          <h3>从一个业务对象开始</h3>
          <p>例如设备、订单或客户</p>
          <button type="button" className="primary" onClick={add}>
            添加第一个对象
          </button>
        </div>
      )}
      <fieldset className="on-inspector" disabled={locked}>
        {c ? (
          <>
            <div className="on-section">
              <strong>对象定义</strong>
              <button
                type="button"
                title="删除对象"
                onClick={() => {
                  const related = m.relations.filter((x) => x.from === c.id || x.to === c.id);
                  if (
                    !confirm(
                      "从草稿移除 " +
                        c.label +
                        " 及 " +
                        related.length +
                        " 条关系？原表和记录将保留。",
                    )
                  )
                    return;
                  change({
                    ...m,
                    concepts: m.concepts.filter((x) => x !== c),
                    relations: m.relations.filter((x) => !related.includes(x)),
                  });
                  pick("");
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
            <label>
              对象名称
              <input value={c.label} onChange={(e) => update({ label: e.target.value })} />
            </label>
            <label>
              业务说明
              <textarea
                aria-label="业务说明"
                rows={2}
                placeholder="每条记录代表什么？"
                value={c.description}
                onChange={(e) => update({ description: e.target.value })}
              />
            </label>
            <label>
              别名
              <input
                value={c.aliases}
                onChange={(e) => update({ aliases: e.target.value })}
                placeholder="多个别名用逗号分隔"
              />
            </label>
            {check("抽象对象（只定义公共属性）", c.abstract, (v) =>
              update({ abstract: v, parent: "", base: "", strict: false, mapping: {} }),
            )}
            {!c.abstract && m.concepts.some((a) => a.abstract) && (
              <label>
                继承自
                <select value={c.parent} onChange={(e) => update({ parent: e.target.value })}>
                  <option value="">不继承</option>
                  {m.concepts
                    .filter((x) => x.abstract)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <div className="on-section">
              <strong>属性 · {c.props.length}</strong>
              <button
                type="button"
                onClick={() =>
                  update({ props: [...c.props, prop("属性 " + (c.props.length + 1))] })
                }
              >
                <Plus size={14} />
                添加属性
              </button>
            </div>
            {c.props.map((p, i) => {
              const patch = (value: Partial<Prop>) =>
                update({ props: c.props.map((x) => (x === p ? { ...p, ...value } : x)) });
              return (
                <div className="on-prop" key={p.id}>
                  <div className="on-line">
                    <input
                      aria-label={"属性名 " + (i + 1)}
                      value={p.label}
                      onChange={(e) => patch({ label: e.target.value })}
                    />
                    <select
                      aria-label={"类型 " + (i + 1)}
                      value={p.kind}
                      onChange={(e) => patch({ kind: e.target.value as Prop["kind"] })}
                    >
                      {Object.entries(kinds).map(([id, v]) => (
                        <option key={id} value={id}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      title="移除属性"
                      onClick={() => {
                        if (
                          c.mapping[p.id] &&
                          !confirm("此属性已有数据映射。移除后将保留原表字段，需重新校验并审阅。")
                        )
                          return;
                        const mapping = { ...c.mapping };
                        delete mapping[p.id];
                        update({ props: c.props.filter((x) => x !== p), mapping });
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {p.kind === "select" && (
                    <input
                      aria-label="枚举选项"
                      value={p.choices.join(",")}
                      placeholder="选项用逗号分隔"
                      onChange={(e) => patch({ choices: e.target.value.split(/[,，]/) })}
                    />
                  )}
                  <div className="on-line">
                    {check("业务键", p.key, (v) => patch({ key: v, required: v || p.required }))}
                    {check("必填", p.required || p.key, (v) => patch({ required: v }))}
                    {check("唯一", p.unique, (v) => patch({ unique: v }))}
                  </div>
                  <details>
                    <summary>单位与默认值</summary>
                    <div className="on-line">
                      <input
                        aria-label="单位"
                        value={p.unit}
                        placeholder="单位"
                        onChange={(e) => patch({ unit: e.target.value })}
                      />
                      <input
                        aria-label="默认值"
                        value={p.initial}
                        placeholder="默认值"
                        onChange={(e) => patch({ initial: e.target.value })}
                      />
                    </div>
                  </details>
                </div>
              );
            })}
            <p className="on-hint">同时勾选多个业务键可定义复合键。</p>
            {!c.abstract && (
              <div className="on-section">
                <strong>单表指标</strong>
                <button
                  type="button"
                  disabled={!propsOf(m, c).length}
                  onClick={() => {
                    const field =
                      propsOf(m, c).find((p) => p.kind === "number") ?? propsOf(m, c)[0];
                    change({
                      ...m,
                      measures: [
                        ...(m.measures ?? []),
                        {
                          id: uid("m"),
                          label: field.label + (field.kind === "number" ? "合计" : "计数"),
                          field: field.id,
                          unit: field.unit,
                          concept: c.id,
                          fn: field.kind === "number" ? "sum" : "count",
                        },
                      ],
                    });
                  }}
                >
                  <Plus size={14} />
                  添加指标
                </button>
              </div>
            )}
          </>
        ) : r ? (
          <>
            <div className="on-section">
              <strong>关系定义</strong>
              <button
                type="button"
                title="删除关系"
                onClick={() => {
                  change({ ...m, relations: m.relations.filter((x) => x !== r) });
                  pick("");
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
            {(["from", "to"] as const).map((k) => (
              <label key={k}>
                {k === "from" ? "起始对象" : "目标对象"}
                <select value={r[k]} onChange={(e) => updateRel({ [k]: e.target.value })}>
                  {types.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              关系名称
              <input value={r.label} onChange={(e) => updateRel({ label: e.target.value })} />
            </label>
            <label>
              反向关系
              <input value={r.inverse} onChange={(e) => updateRel({ inverse: e.target.value })} />
            </label>
            <label>
              关系基数
              <select
                value={r.many ? "many" : r.oneToOne ? "one" : "single"}
                onChange={(e) =>
                  updateRel({ many: e.target.value === "many", oneToOne: e.target.value === "one" })
                }
              >
                <option value="single">多对一</option>
                <option value="one">一对一</option>
                <option value="many">多对多</option>
              </select>
            </label>
            {check("必须关联目标", !!r.min, (v) => updateRel({ min: v ? 1 : 0 }))}
            {check("允许指向同一条记录", r.self, (v) => updateRel({ self: v }))}
            <p className="on-hint">
              每条{types.find((x) => x.id === r.from)?.label}
              {r.min ? "必须" : "可以"}关联{r.many ? "多个" : "一个"}
              {types.find((x) => x.id === r.to)?.label}。反向关系由同一组记录计算。
            </p>
          </>
        ) : (
          <p className="on-hint">从左侧选择对象或关系查看定义。</p>
        )}
        {m.measures
          ?.filter(
            (def) =>
              def.concept === c?.id ||
              def.id === selected ||
              !m.concepts.some((type) => type.id === def.concept),
          )
          .map((def) => {
            const target = m.concepts.find((x) => x.id === def.concept);
            const patch = (v: Partial<typeof def>) =>
              change({
                ...m,
                measures: m.measures?.map((x) => (x === def ? { ...def, ...v } : x)),
              });
            return (
              <div className="on-prop" key={def.id}>
                <label>
                  指标名称
                  <input value={def.label} onChange={(e) => patch({ label: e.target.value })} />
                </label>
                <label>
                  指标字段
                  <select value={def.field} onChange={(e) => patch({ field: e.target.value })}>
                    <option value="">请选择有效属性</option>
                    {target &&
                      propsOf(m, target).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="on-line">
                  <select
                    aria-label="聚合方式"
                    value={def.fn}
                    onChange={(e) => patch({ fn: e.target.value as typeof def.fn })}
                  >
                    <option value="sum">求和</option>
                    <option value="avg">平均值</option>
                    <option value="count">非空计数</option>
                    <option value="ratio">条件占比</option>
                  </select>
                  <input
                    aria-label="指标单位"
                    value={def.unit}
                    onChange={(e) => patch({ unit: e.target.value })}
                    placeholder="单位"
                  />
                  <button
                    type="button"
                    title="删除指标"
                    onClick={() => change({ ...m, measures: m.measures?.filter((x) => x !== def) })}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
      </fieldset>
    </div>
  );
}

export function Mappings({
  m,
  sources,
  change,
  locked,
  provision,
  check,
  preview,
  counts,
}: {
  m: Model;
  preview: Row[];
  counts?:Record<string,number>;
  sources: Source[];
  change: (x: Model) => void;
  locked: boolean;
  provision: () => void;
  check: () => void;
}) {
  return (
    <div className="on-content">
      <div className="on-heading">
        <div>
          <h2>数据映射</h2>
          <p>可先发布未绑定的词汇版。需要录入实例时，为所有具体对象绑定数据表。</p>
        </div>
        <button type="button" onClick={check}>
          检查数据
        </button>
        <button type="button" className="primary" disabled={locked} onClick={provision}>
          <Database size={16} />
          生成表与关系
        </button>
      </div>
      <MappingPreview model={m} sources={sources} locked={locked} change={change}/>
      {m.concepts
        .filter((c) => !c.abstract)
        .map((c) => {
          const sample = preview.filter((row) => row.concept === c.id);
          const source = sources.find((b) => b.id === c.base);
          const patch = (v: Partial<Concept>) =>
            change({ ...m, concepts: m.concepts.map((x) => (x === c ? { ...x, ...v } : x)) });
          return (
            <fieldset key={c.id} disabled={locked} className="on-card">
              <div className="on-line">
                <Box size={18} />
                <h3>{c.label}</h3>
                <ChevronRight size={16} />
                <select
                  aria-label={"绑定 " + c.label}
                  value={c.base}
                  onChange={(e) => patch({ base: e.target.value, mapping: {}, strict: false })}
                >
                  <option value="">待创建或选择已有表</option>
                  {sources.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.name} · {s.slug}
                    </option>
                  ))}
                </select>
                {source && (
                  <a target="_blank" rel="noreferrer" href={"/dashboard/local/base/" + source.slug}>
                    打开原表 ↗
                  </a>
                )}
              </div>
              {source && (
                <label className="on-check">
                  <input
                    type="checkbox"
                    checked={c.strict}
                    onChange={(e) => patch({ strict: e.target.checked })}
                  />
                  强约束 · 发布后阻止违反定义的记录变更，关闭时仅监测已有表
                </label>
              )}
              <table>
                <thead>
                  <tr>
                    <th>业务属性 / 正向关系</th>
                    <th>类型</th>
                    <th>来源字段</th>
                  </tr>
                </thead>
                <tbody>
                  {[...propsOf(m, c), ...m.relations.filter((r) => r.from === c.id)].map((el) => (
                    <tr key={el.id}>
                      <td>
                        {"key" in el && el.key && <KeyRound size={13} />} {el.label}
                      </td>
                      <td>{"kind" in el ? kinds[el.kind] : "关联"}</td>
                      <td>
                        {source ? (
                          <select
                            aria-label={c.label + " " + el.label}
                            value={c.mapping[el.id] || ""}
                            onChange={(e) =>
                              patch({ mapping: { ...c.mapping, [el.id]: e.target.value } })
                            }
                          >
                            <option value="">请选择字段</option>
                            {source.fields.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name} · {f.type}
                              </option>
                            ))}
                          </select>
                        ) : (
                          "生成时添加"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {sample.length > 0 && (
                <details open>
                  <summary>校验范围 · 共 {counts?.[c.id]??sample.length} 条，预览前 5 条</summary>
                  <div className="on-table">
                    <table>
                      <thead>
                        <tr>
                          {propsOf(m, c).map((p) => (
                            <th key={p.id}>{p.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sample.slice(0, 5).map((r) => (
                          <tr key={r.id}>
                            {propsOf(m, c).map((p) => (
                              <td key={p.id}>{String(r.values[p.id] ?? "—")}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
              {c.base && !source && (
                <p className="on-alert">原表不可用，请核实访问范围和归档状态。</p>
              )}
            </fieldset>
          );
        })}
    </div>
  );
}
