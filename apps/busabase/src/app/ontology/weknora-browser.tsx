"use client";
import type { ModelEvidence } from "busabase-core/ontology/discovery";
import { ChevronLeft, ChevronRight, FileText, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { request } from "./client";

type DocumentItem = {
  id: string;
  title: string;
  format: string;
  updatedAt: string | null;
  status: string;
  ready: boolean;
};
type Block = { id: string; index: number; revision: number; length: number; ready: boolean };
type Page<T> = { page: number; total: number; more: boolean; items: T[] };
export type VerifiedWindow = {
  text: string;
  partialStart?: boolean;
  partialEnd?: boolean;
  evidence: ModelEvidence;
  fingerprint: string;
  title?: string;
  change?: "new" | "unchanged" | "changed";
};
type Picked = {
  document: string;
  chunk: string;
  start: number;
  revision: number;
  title: string;
  index: number;
  length: number;
};
type Mode =
  | { kind: "model"; remaining: number; accept: (windows: VerifiedWindow[]) => void }
  | { kind: "facts"; selected: string[]; select: (ids: string[]) => void };
type Props = {
  id: string;
  source: string;
  mode: Mode;
  explain: (e: unknown) => string;
  perform?: (work: () => Promise<void>) => Promise<void>;
};
const labels: Record<string, string> = {
  completed: "已解析",
  pending: "待解析",
  processing: "解析中",
  failed: "解析失败",
  disabled: "已停用",
  deleted: "已删除",
};

function Pager({
  page,
  total,
  more,
  turn,
}: {
  page: number;
  total: number;
  more: boolean;
  turn: (n: number) => void;
}) {
  return (
    <div className="wk-pager">
      <small>
        共 {total} 项 · 第 {page} 页
      </small>
      <button
        type="button"
        aria-label="上一页"
        disabled={page === 1}
        onClick={() => turn(page - 1)}
      >
        <ChevronLeft size={14} />
      </button>
      <button type="button" aria-label="下一页" disabled={!more} onClick={() => turn(page + 1)}>
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

function useList<T>(action: string, params: object | null, refresh: number) {
  const key = params ? JSON.stringify(params) : "";
  const [state, set] = useState<{ key: string; refresh: number; data?: Page<T>; error?: Error }>();
  useEffect(() => {
    if (!key) return;
    const ac = new AbortController();
    request<Page<T>>(action, JSON.parse(key), ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) set({ key, refresh, data });
      })
      .catch((e) => {
        if (!ac.signal.aborted) set({ key, refresh, error: e });
      });
    return () => ac.abort();
  }, [action, key, refresh]);
  return state?.key === key && state.refresh === refresh ? state : undefined;
}

export function WeKnoraBrowser({ id, source, mode, explain, perform }: Props) {
  const [keyword, edit] = useState("");
  const [filter, search] = useState("");
  const [page, turn] = useState(1);
  const [refresh, reload] = useState(0);
  const [doc, open] = useState<DocumentItem>();
  const [blockPage, move] = useState(1);
  const [picked, pick] = useState<Picked[]>([]);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const list = useList<DocumentItem>(
    "wk-documents",
    { id, source, page, keyword: filter },
    refresh,
  );
  const blocks = useList<Block>(
    "wk-chunks",
    doc ? { id, source, document: doc.id, page: blockPage } : null,
    refresh,
  );
  const reset = () => {
    open(undefined);
    move(1);
    warn("");
  };
  const fetchWindow = async () => {
    if (mode.kind !== "model" || !picked.length) return;
    wait(true);
    warn("");
    try {
      const { windows } = await request<{ windows: VerifiedWindow[] }>("wk-preview", {
        id,
        source,
        picks: picked.map(({ document, chunk, revision, start }) => ({
          document,
          chunk,
          revision,
          start,
        })),
      });
      if (windows.length !== picked.length) throw Error("BAD_CONTRACT");
      mode.accept(windows.map((w, i) => ({ ...w, title: picked[i].title })));
      pick([]);
    } catch (e) {
      warn(explain(e));
    } finally {
      wait(false);
    }
  };
  const find = () => {
    reset();
    turn(1);
    search(keyword.trim());
    reload((n) => n + 1);
  };
  return (
    <fieldset disabled={busy} className="wk-browser" aria-label="WeKnora 文档目录">
      <div className="wk-header">
        <strong>
          <FileText size={17} />
          知识库文档
        </strong>
        <button
          type="button"
          onClick={() => {
            reset();
            pick([]);
            reload((n) => n + 1);
          }}
        >
          <RefreshCw size={14} />
          刷新目录
        </button>
      </div>
      <div className="wk-search">
        <input
          value={keyword}
          placeholder="输入文档标题或文件名"
          aria-label="搜索知识库文档"
          maxLength={120}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              find();
            }
          }}
        />
        <button type="button" onClick={find}>
          <Search size={14} />
          搜索
        </button>
      </div>
      {!list && <p role="status">正在读取已授权目录…</p>}
      {list?.error && (
        <p className="oi-alert" role="alert">
          {explain(list.error)}
        </p>
      )}
      {list?.data && (
        <>
          {!list.data.items.length && <p>没有匹配文档，请检查关键词或知识库范围。</p>}
          {list.data.items.map((item) => {
            const meta = [
              item.format,
              labels[item.status] ?? item.status,
              item.updatedAt?.slice(0, 10),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div className="wk-entry" data-open={doc?.id === item.id} key={item.id}>
                {mode.kind === "facts" ? (
                  <label className="on-check">
                    <input
                      type="checkbox"
                      checked={mode.selected.includes(item.id)}
                      disabled={
                        !item.ready ||
                        (mode.selected.length >= 8 && !mode.selected.includes(item.id))
                      }
                      onChange={() =>
                        mode.select(
                          mode.selected.includes(item.id)
                            ? mode.selected.filter((x) => x !== item.id)
                            : [...mode.selected, item.id],
                        )
                      }
                    />
                    {item.title}
                  </label>
                ) : (
                  <span>{item.title}</span>
                )}
                <small>{meta}</small>
                {mode.kind === "model" && (
                  <button
                    type="button"
                    disabled={!item.ready}
                    aria-expanded={doc?.id === item.id}
                    onClick={() => {
                      move(1);
                      open(doc?.id === item.id ? undefined : item);
                      warn("");
                    }}
                  >
                    {doc?.id === item.id ? "收起分块" : "选择分块"}
                  </button>
                )}
              </div>
            );
          })}
          <Pager
            {...list.data}
            turn={(n) => {
              reset();
              turn(n);
            }}
          />
        </>
      )}
      {mode.kind === "facts" && (
        <small>已选 {mode.selected.length} / 8 份文档。抽取时优先使用勾选的文档。</small>
      )}
      {mode.kind === "model" && (
        <>
          {doc && (
            <div className="wk-blocks">
              <strong>{doc.title}</strong>
              {!blocks && <p>读取分块中…</p>}
              {blocks?.error && (
                <p className="oi-alert" role="alert">
                  {explain(blocks.error)}
                </p>
              )}
              {blocks?.data && (
                <>
                  {!blocks.data.items.length && <p>暂无可用的文本分块。</p>}
                  {blocks.data.items.map((b) => {
                    const chosen = picked.some((p) => p.chunk === b.id && p.document === doc.id);
                    return (
                      <label className="on-check" key={b.id}>
                        <input
                          type="checkbox"
                          checked={chosen}
                          disabled={!b.ready || (!chosen && picked.length >= mode.remaining)}
                          onChange={() => {
                            warn("");
                            pick(
                              chosen
                                ? picked.filter((p) => p.chunk !== b.id || p.document !== doc.id)
                                : [
                                    ...picked,
                                    {
                                      document: doc.id,
                                      chunk: b.id,
                                      index: b.index,
                                      title: doc.title,
                                      revision: b.revision,
                                      length: b.length,
                                      start: 0,
                                    },
                                  ],
                            );
                          }}
                        />
                        分块 {b.index + 1} ·{" "}
                        {b.ready ? `${b.length} 字符 · 修订 ${b.revision}` : "不可用"}
                      </label>
                    );
                  })}
                  <Pager {...blocks.data} turn={move} />
                </>
              )}
            </div>
          )}
          {picked.map((item) => (
            <div className="wk-selected" key={JSON.stringify([item.document, item.chunk])}>
              <span>
                {item.title} · 分块 {item.index + 1}
              </span>
              {item.length > 1600 && (
                <label>
                  起始位置
                  <input
                    type="number"
                    min={0}
                    max={item.length - 1}
                    value={item.start}
                    onChange={(e) =>
                      pick(
                        picked.map((x) =>
                          x === item ? { ...item, start: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                </label>
              )}
              <button type="button" onClick={() => pick(picked.filter((x) => x !== item))}>
                移除
              </button>
            </div>
          ))}
          <div className="wk-header">
            <small>
              可跨文档勾选 · 已选 {picked.length} / {mode.remaining} 个片段
            </small>
            <button
              type="button"
              className="primary"
              disabled={
                !picked.length ||
                picked.length > mode.remaining ||
                picked.some((x) => !Number.isInteger(x.start) || x.start < 0 || x.start >= x.length)
              }
              onClick={() => (perform ? perform(fetchWindow) : fetchWindow())}
            >
              {busy ? "正在回读…" : "核对所选原文"}
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="oi-alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
