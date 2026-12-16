"use client";
import { useEffect, useState } from "react";
import { type Row } from "busabase-core/ontology/model";
import { reference } from "busabase-core/ontology/query";
import { type Info, request } from "./client";

type Page = { rows: Row[]; offset: number; total: number; metrics: Record<string, number | null> };
type Graph = {
  rows: Row[];
  steps: { id: string; via: string; level: number }[];
  truncated: boolean;
};
export function useInstances<T extends Page | Graph>(info: Info, body: object | null) {
  const key =
    body && info.live.counts
      ? JSON.stringify({ id: info.model.id, version: info.model.active, ...body })
      : "";
  const [state, set] = useState<{ key: string; info: Info; data?: T; error?: string }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<T>("instance-page", JSON.parse(key), controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) set({ key, info, data });
        })
        .catch((e) => {
          if (!controller.signal.aborted) set({ key, info, error: e.message });
        });
    }, 100);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [info, key]);
  return state?.key === key && state.info === info ? state : { data: undefined, error: undefined };
}
export function usePage(info: Info, concept: string, search: string, page: number) {
  return useInstances<Page>(info, concept ? { concept, search, offset: page * 50 } : null);
}
export function useGraph(info: Info, concept: string, row: string, depth: number) {
  return useInstances<Graph>(info, row && row !== "new" ? { concept, row, depth } : null);
}
export async function lookup(info: Info, ids: string[], signal?: AbortSignal) {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows: Row[] = [];
  for (let i = 0; i < unique.length; i += 200) {
    const result = await request<{ rows: Row[] }>(
      "instance-page",
      { id: info.model.id, version: info.model.active, refs: unique.slice(i, i + 200) },
      signal,
    );
    rows.push(...result.rows);
  }
  return rows;
}
export function InstancePicker({
  info,
  label,
  target,
  ids,
  onChange,
  many = false,
}: {
  info: Info;
  label: string;
  target?: string;
  ids: string[];
  many?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const m = info.history[0].body;
  const [type, choose] = useState(target ?? m.concepts.find((c) => !c.abstract)?.id ?? "");
  const [search, find] = useState("");
  const [page, turn] = useState(0);
  const [picked, set] = useState<Row[]>([]);
  const [failure, warn] = useState("");
  const { data, error } = usePage(info, type, search, page);
  const key = JSON.stringify(ids);
  useEffect(() => {
    const controller = new AbortController();
    void lookup(info, JSON.parse(key), controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) {
          set(r);
          warn("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) warn(e.message);
      });
    return () => controller.abort();
  }, [info, key]);
  const title = (r: Row) => reference(m, r).label;
  return (
    <div className="on-card">
      <strong>{label}</strong>
      {!target && (
        <select
          aria-label={label + "类型"}
          value={type}
          onChange={(e) => {
            choose(e.target.value);
            find("");
            turn(0);
          }}
        >
          {m.concepts
            .filter((c) => !c.abstract)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
        </select>
      )}
      <input
        placeholder={"搜索" + label}
        value={search}
        maxLength={160}
        onChange={(e) => {
          find(e.target.value);
          turn(0);
        }}
      />
      <select
        aria-label={label}
        value=""
        onChange={(e) => {
          if (e.target.value) onChange(many ? [...ids, e.target.value] : [e.target.value]);
        }}
      >
        <option value="">{data ? `选择记录（共 ${data.total} 条）` : "正在查询…"}</option>
        {data?.rows
          .filter((r) => !ids.includes(r.id))
          .map((r) => (
            <option key={r.id} value={r.id}>
              {title(r)}
            </option>
          ))}
      </select>
      {!!data && data.total > 50 && (
        <div className="on-line">
          <button type="button" disabled={!data.offset} onClick={() => turn(data.offset / 50 - 1)}>
            上一页
          </button>
          <span>
            {data.offset / 50 + 1} / {Math.ceil(data.total / 50)}
          </span>
          <button
            type="button"
            disabled={data.offset + 50 >= data.total}
            onClick={() => turn(data.offset / 50 + 1)}
          >
            下一页
          </button>
        </div>
      )}
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {ids.map((id) => {
        const r = picked.find((r) => r.id === id);
        return (
          <button type="button" key={id} onClick={() => onChange(ids.filter((i) => i !== id))}>
            {r ? title(r) : id} ×
          </button>
        );
      })}
    </div>
  );
}
