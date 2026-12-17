"use client";
import { useState } from "react";
import { changes, propsOf, type Model } from "busabase-core/ontology/model";
import { type SavedView, cleanView } from "busabase-core/ontology/explorer";
import type { Info } from "./client";

export function defaultView(m: Model, id: string): SavedView {
  const c = m.concepts.find((c) => c.id === id)!;
  return {
    name: "默认视图",
    concept: id,
    columns: propsOf(m, c).map((p) => p.id),
    metrics: (m.measures ?? []).filter((d) => d.concept === id).map((d) => d.id),
    style: "table",
  };
}
const storageKey = (scope: string, version: number, concept: string) =>
  "ontology.views." + JSON.stringify([scope, version, concept]);
function read(key: string, m: Model, concept: string) {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(raw)
      ? raw.map((x) => cleanView(x, m)).filter((x): x is SavedView => x?.concept === concept)
      : [];
  } catch {
    return [];
  }
}
export function loadView(scope: string, version: number, m: Model, concept: string) {
  return read(storageKey(scope, version, concept), m, concept)[0] ?? defaultView(m, concept);
}
export function AppViews({
  info,
  scope,
  view,
  update,
}: {
  info: Info;
  scope: string;
  view: SavedView;
  update: (view: SavedView) => void;
}) {
  const { active } = info.model;
  const m = info.history.find((v) => v.version === active)!.body;
  const c = m.concepts.find((c) => c.id === view.concept)!;
  const key = storageKey(scope, active, c.id);
  const [views, set] = useState(() => read(key, m, c.id));
  const [notice, notify] = useState("");
  const earlier = info.history.filter((h) => h.version < active);
  const [before, compare] = useState(earlier[0]?.version);
  const old = earlier.find((h) => h.version === before);
  const prior = old ? read(storageKey(scope, old.version, c.id), old.body, c.id) : [];
  function persist(next: SavedView[], message: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
      notify(message);
      return true;
    } catch {
      notify("此浏览器暂时无法保存视图");
      return false;
    }
  }
  function change(v: SavedView) {
    update(v);
    notify("");
  }
  function toggle(field: "columns" | "metrics", id: string) {
    const a = view[field];
    change({ ...view, [field]: a.includes(id) ? a.filter((x) => x !== id) : [...a, id] });
  }
  const metrics = m.measures?.filter((d) => d.concept === c.id) ?? [];
  return (
    <div className="on-card ov">
      <div className="on-line">
        <select
          aria-label="已保存视图"
          value=""
          onChange={(e) => change(views[Number(e.target.value)] ?? defaultView(m, c.id))}
        >
          <option value="">切换视图</option>
          <option value="-1">恢复默认布局</option>
          {views.map((v, i) => (
            <option key={v.name} value={i}>
              {v.name}
            </option>
          ))}
        </select>
        <input
          aria-label="视图名称"
          maxLength={40}
          value={view.name}
          onChange={(e) => change({ ...view, name: e.target.value })}
        />
        <button
          type="button"
          className={view.style === "table" ? "active" : ""}
          onClick={() => change({ ...view, style: "table" })}
        >
          表格
        </button>
        <button
          type="button"
          className={view.style === "cards" ? "active" : ""}
          onClick={() => change({ ...view, style: "cards" })}
        >
          卡片
        </button>
        <button
          type="button"
          disabled={!view.name.trim()}
          onClick={() => {
            const v = cleanView(view, m)!;
            if (
              persist(
                [v, ...views.filter((x) => x.name !== v.name)],
                "已保存到此浏览器，同名视图将更新",
              )
            )
              update(v);
          }}
        >
          保存视图
        </button>
        <button
          type="button"
          disabled={!views.some((x) => x.name === view.name)}
          onClick={() => {
            const next = views.filter((x) => x.name !== view.name);
            if (persist(next, "已删除视图")) update(next[0] ?? defaultView(m, c.id));
          }}
        >
          删除视图
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <details>
        <summary>配置显示列和指标</summary>
        <div className="on-line">
          {propsOf(m, c).map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                disabled={p.key}
                checked={view.columns.includes(p.id)}
                onChange={() => toggle("columns", p.id)}
              />
              {p.label}
            </label>
          ))}
        </div>
        {metrics.length > 0 && (
          <div className="on-line">
            {metrics.map((d) => (
              <label key={d.id}>
                <input
                  type="checkbox"
                  checked={view.metrics.includes(d.id)}
                  onChange={() => toggle("metrics", d.id)}
                />
                {d.label}
              </label>
            ))}
          </div>
        )}
      </details>
      {old && (
        <details>
          <summary>
            应用升级预览 · v{old.version} → v{active}
          </summary>
          <select aria-label="升级来源" value={before} onChange={(e) => compare(+e.target.value)}>
            {earlier.map((h) => (
              <option key={h.version} value={h.version}>
                v{h.version}
              </option>
            ))}
          </select>
          <p>应用已使用当前发布版。可预览旧版视图并另存到当前版。</p>
          {changes(old.body, m).map((d) => (
            <p key={d.id}>
              {d.impact} · {d.label} · {!d.next ? "移除" : !d.prev ? "新增" : "修改"}{" "}
              {d.affected.join("、")}
            </p>
          ))}
          {prior.map((v) => {
            const next = cleanView(v, m);
            if (!next) return null;
            const dropped = [
              ...v.columns.filter((id) => !next.columns.includes(id)),
              ...v.metrics.filter((id) => !next.metrics.includes(id)),
            ];
            return (
              <div className="on-line" key={v.name}>
                <button type="button" onClick={() => change(next)}>
                  预览视图 · {v.name}
                </button>
                <small>移除 {dropped.length} 项失效配置</small>
              </div>
            );
          })}
        </details>
      )}
    </div>
  );
}
