"use client";
import { useState } from "react";
import type { Model, Source } from "busabase-core/ontology/model";
import { mappingSuggestions } from "busabase-core/ontology/mapping-suggestions";

export function MappingPreview({
  model,
  sources,
  locked,
  change,
}: {
  model: Model;
  sources: Source[];
  locked: boolean;
  change: (m: Model) => void;
}) {
  const [open, show] = useState(false);
  if (!sources.length || !model.concepts.some((c) => !c.abstract)) return null;
  const result = open ? mappingSuggestions(model, sources) : null;
  return (
    <div className="on-card">
      <div className="on-line">
        <button className="outline" disabled={locked} type="button" onClick={() => show(!open)}>
          {open ? "收起映射建议" : "匹配已有业务表"}
        </button>
        <small>依据对象名、别名、业务键和字段类型匹配，保留已有绑定。</small>
      </div>
      {result && (
        <>
          <p>
            建议补齐 {result.changes.length} 项 · 需人工核实 {result.issues.length} 项
          </p>
          <ul>
            {result.changes.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          {!!result.issues.length && (
            <div className="on-alert">
              {result.issues.map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>
          )}
          <p>新绑定默认仅监测。请检查实际数据的业务键唯一性和关系完整性，再保存或提交。</p>
          <button
            type="button"
            className="primary"
            disabled={locked || !result.changes.length}
            onClick={() => {
              change(result.draft);
              show(false);
            }}
          >
            应用建议到编辑区
          </button>
        </>
      )}
    </div>
  );
}
