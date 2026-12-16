"use client";
import { useEffect, useState } from "react";
import type { BlockChange } from "busabase-core/ontology/wk-delta";
import { request } from "./client";
import type { VerifiedWindow } from "./weknora-browser";

type Task = {
  id: string;
  state: string;
  phase: string;
  checkpoint: number;
  documents: number;
  completed: number;
  blocks: number;
  error?: string;
  watermark?: string;
  counts?: Record<string, number>;
  changes: BlockChange[];
};
const label = {
  added: "新增",
  updated: "更新",
  removed: "移除",
  disabled: "停用",
  unchanged: "未变",
};
const phases: Record<string, string> = {
  list: "读取目录",
  chunks: "检查分块",
  confirm: "复查目录",
  done: "同步完成",
};
export function KnowledgeSync({
  id,
  source,
  remaining,
  accept,
  explain,
  perform,
}: {
  id: string;
  source: string;
  remaining: number;
  accept: (v: VerifiedWindow[]) => void;
  explain: (error: unknown) => string;
  perform: (work: () => Promise<void>) => Promise<void>;
}) {
  const [task, set] = useState<Task | null>();
  const [refresh, update] = useState(0);
  const [error, warn] = useState("");
  const [picked, choose] = useState<BlockChange[]>([]);
  const [page, turn] = useState(0);
  const [pending, wait] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read(job?: string) {
      try {
        const r = await request<Task | null>(
          job ? "wk-sync-step" : "wk-sync-status",
          { id, source, job },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        set(r);
        warn("");
        if (r && ["queued", "running"].includes(r.state))
          timer = setTimeout(() => void read(r.id), r.state === "running" ? 1500 : 250);
      } catch (e) {
        if (!ac.signal.aborted) warn(explain(e));
      }
    }
    void read();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [id, source, refresh, explain]);
  async function act(action: string) {
    wait(true);
    try {
      const result = await request<Task>(action, {
        id,
        source,
        job: task?.id,
        key: crypto.randomUUID(),
      });
      choose([]);
      turn(0);
      set(result);
      update((n) => n + 1);
    } catch (e) {
      warn(explain(e));
    } finally {
      wait(false);
    }
  }
  const active = task && ["running", "queued"].includes(task.state);
  const changes = task?.changes ?? [];
  return (
    <details className="wk-blocks">
      <summary>增量同步与变更建议</summary>
      <p>
        逐页比对当前知识库的文档和分块，只保存定位、修订和摘要。同步不调用模型。勾选变化的片段并核对后，可按当前目录重新生成建议。
      </p>
      {task && (
        <p role="status">
          {task.state === "failed"
            ? "同步中断"
            : task.state === "cancelled"
              ? "已取消"
              : phases[task.phase]}{" "}
          · 检查点 {task.checkpoint} · 文档 {task.completed}/{task.documents} · 分块 {task.blocks}
        </p>
      )}
      {task?.watermark && (
        <small>目录最近更新时间 {new Date(task.watermark).toLocaleString()}</small>
      )}
      <div className="on-line">
        {!active && (
          <button
            disabled={pending}
            type="button"
            className="outline"
            onClick={() => act("wk-sync-start")}
          >
            同步知识库
          </button>
        )}
        {active && (
          <button disabled={pending} type="button" onClick={() => act("wk-sync-cancel")}>
            取消同步
          </button>
        )}
        {task?.state === "failed" && (
          <button disabled={pending} type="button" onClick={() => act("wk-sync-retry")}>
            {task.error === "SOURCE_CHANGED" ? "重新扫描" : "从检查点继续"}
          </button>
        )}
        {error && (
          <button type="button" onClick={() => update((n) => n + 1)}>
            刷新任务
          </button>
        )}
      </div>
      {(error || task?.error) && <p role="alert">{error || explain(task?.error)}</p>}
      {task?.state === "done" && task.counts && (
        <>
          <p>
            {Object.entries(label)
              .map(([k, v]) => v + " " + task.counts?.[k])
              .join(" · ")}
          </p>
          {changes.slice(page * 10, page * 10 + 10).map((c) => (
            <label key={JSON.stringify([c.document, c.chunk])} className="on-check">
              <input
                type="checkbox"
                checked={picked.includes(c)}
                disabled={
                  c.state === "disabled" ||
                  c.state === "removed" ||
                  (!picked.includes(c) && picked.length >= remaining)
                }
                onChange={() =>
                  choose(picked.includes(c) ? picked.filter((v) => v !== c) : [...picked, c])
                }
              />
              {label[c.state]} · {c.document} · 分块 {c.index + 1} · 修订 {c.revision}
            </label>
          ))}
          {changes.length > 10 && (
            <div className="on-line">
              <button type="button" disabled={!page} onClick={() => turn(page - 1)}>
                上一页变更
              </button>
              <small>
                {page + 1} / {Math.ceil(changes.length / 10)}
              </small>
              <button
                type="button"
                disabled={(page + 1) * 10 >= changes.length}
                onClick={() => turn(page + 1)}
              >
                下一页变更
              </button>
            </div>
          )}
          {changes.length > 0 && (
            <button
              type="button"
              disabled={!picked.length || picked.length > remaining}
              onClick={() =>
                perform(async () => {
                  const { windows } = await request<{ windows: VerifiedWindow[] }>("wk-preview", {
                    id,
                    source,
                    picks: picked.map(({ document, chunk, revision }) => ({
                      document,
                      chunk,
                      revision,
                    })),
                  });
                  accept(windows);
                })
              }
            >
              核对变更片段（{picked.length}）
            </button>
          )}
        </>
      )}
    </details>
  );
}
