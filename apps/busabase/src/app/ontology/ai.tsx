"use client";
import type { Generation, ModelEvidence } from "busabase-core/ontology/discovery";
import { useState } from "react";
import { request } from "./client";

type WindowResult = { text: string; evidence: ModelEvidence; fingerprint: string };
type Connections = { id: string; name: string; kind: string; ready: boolean; disabled: boolean }[];

type Page = {
  columns: { slug: string; name: string }[];
  rows: { id: string; values: string[] }[];
  next?: string;
};
export function BaseSample({
  id,
  base,
  name,
  perform,
}: {
  id: string;
  base: string;
  name: string;
  perform: (work: () => Promise<void>) => Promise<void>;
}) {
  const [page, set] = useState<Page>();
  const [history, remember] = useState<string[]>([]);
  const read = (stack: string[]) =>
    perform(async () => {
      set(
        await request<Page>("base-page", { id, bases: [base], after: stack.at(-1) || undefined }),
      );
      remember(stack);
    });
  return (
    <div>
      <button type="button" onClick={() => (page ? set(undefined) : read([]))}>
        {page ? "收起" : "核对数据"} · {name}
      </button>
      {page && (
        <>
          <p>仅在此显示，每页 20 行。最多显示 20 个常规字段，每格 160 字符，已跳过常见敏感列。</p>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  {page.columns.map((c) => (
                    <th key={c.slug}>{c.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.rows.map((row) => (
                  <tr key={row.id}>
                    {row.values.map((v, j) => (
                      <td key={page.columns[j].slug}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="on-line">
            <button
              type="button"
              disabled={!history.length}
              onClick={() => read(history.slice(0, -1))}
            >
              上一页
            </button>
            第 {history.length + 1} 页 · {page.rows.length} 行
            <button
              type="button"
              disabled={!page.next}
              onClick={() => page.next && read([...history, page.next])}
            >
              下一页
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const locator = ({ source, document, chunk, start }: ModelEvidence) => ({
  source,
  document,
  chunk,
  start,
});
export function AiOptions({
  id,
  model,
  connections,
  perform,
  generate,
  ready,
  scope,
}: {
  id: string;
  model: string | null;
  connections: Connections;
  ready: boolean;
  scope: string;
  perform: (work: () => Promise<void>) => Promise<void>;
  generate: (params: object) => Promise<void>;
}) {
  const [goal, setGoal] = useState("");
  const [source, setSource] = useState("");
  const [doc, setDoc] = useState("");
  const [chunk, setChunk] = useState("");
  const [start, setStart] = useState(0);
  const [context, setContext] = useState<WindowResult>();
  const [approved, approve] = useState("");
  const [pending, wait] = useState(false);
  const confirmed = approved === scope;
  const confirm = (yes: boolean) => approve(yes ? scope : "");
  const docs = connections.filter(
    (c) => c.ready && !c.disabled && ["doc", "weknora"].includes(c.kind),
  );
  const remote = docs.some((c) => c.id === source && c.kind === "weknora");
  function reset() {
    setContext(undefined);
    confirm(false);
  }
  if (!model)
    return (
      <p className="on-hint">
        本机 AI 未启用。请在服务端指定 ONTOLOGY_AI_MODEL 并启动本机 Ollama。仍可直接扫描目录。
      </p>
    );
  return (
    <>
      <label>
        业务建模需求
        <textarea
          value={goal}
          maxLength={1200}
          rows={3}
          placeholder="描述业务对象、唯一标识、关系和统计口径"
          onChange={(e) => {
            setGoal(e.target.value);
            confirm(false);
          }}
        />
      </label>
      <label>
        建模文档
        <select
          value={source}
          onChange={(e) => {
            reset();
            setSource(e.target.value);
            setDoc("");
            setChunk("");
            setStart(0);
          }}
        >
          <option value="">不附带原文</option>
          {docs.map((x) => (
            <option key={x.id} value={x.id}>
              {x.kind === "doc" ? "工作区文档" : "WeKnora"} · {x.name}
            </option>
          ))}
        </select>
      </label>
      {!docs.length && <p>可在「文档与证据」添加来源，再选取原文作为建模依据。</p>}
      {source && (
        <>
          {remote && (
            <div className="on-line">
              <label>
                WeKnora 文档 ID
                <input
                  value={doc}
                  onChange={(e) => {
                    reset();
                    setDoc(e.target.value);
                  }}
                />
              </label>
              <label>
                分块 ID（留空取首块）
                <input
                  value={chunk}
                  onChange={(e) => {
                    reset();
                    setChunk(e.target.value);
                  }}
                />
              </label>
            </div>
          )}
          <div className="on-line">
            <label>
              原文起始位置
              <input
                type="number"
                min={0}
                max={179999}
                value={start}
                onChange={(e) => {
                  reset();
                  setStart(Number(e.target.value));
                }}
              />
            </label>
            <button
              type="button"
              disabled={remote && !doc.trim()}
              onClick={() =>
                perform(async () => {
                  reset();
                  setContext(
                    await request<WindowResult>("ai-context", {
                      id,
                      evidence: {
                        source,
                        document: doc.trim() || undefined,
                        chunk: chunk.trim() || undefined,
                        start,
                      },
                    }),
                  );
                })
              }
            >
              核对原文
            </button>
          </div>
          {context && (
            <div className="on-card">
              <small>
                位置 {start}–{context.evidence.end}{" "}
                {context.evidence.truncated ? " · 已截取片段" : ""}
              </small>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{context.text}</p>
            </div>
          )}
        </>
      )}
      <label className="on-check">
        <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
        确认将需求、所选目录的名称与类型、已核对的片段交给本机 Ollama · {model}
      </label>
      <p>不发送表内记录。请先核对文档中的敏感信息。生成结果需要逐项选择、校验和审阅。</p>
      <button
        className="primary"
        type="button"
        disabled={!ready || !confirmed || !goal.trim() || (!!source && !context)}
        onClick={async () => {
          wait(true);
          try {
            await generate({
              goal,
              consent: true,
              evidence: context
                ? { ...locator(context.evidence), fingerprint: context.fingerprint }
                : undefined,
            });
          } finally {
            wait(false);
          }
        }}
      >
        {pending ? "本机正在生成建议…" : "生成 AI 建模建议"}
      </button>
    </>
  );
}

export function Provenance({ id, ai }: { id: string; ai: Generation }) {
  const [quote, set] = useState("");
  const ref = ai.evidence;
  return (
    <div className="on-card" style={{ overflowWrap: "anywhere" }}>
      <strong>
        {ai.provider} · {ai.model}
      </strong>
      {ai.applied && (
        <p>
          修订 {ai.applied.revision} · {ai.applied.actor} 采纳 {ai.applied.paths.length} 项
        </p>
      )}
      {ref && (
        <>
          <p>
            文档 {ref.document} · 分块 {ref.chunk} · 位置 {ref.start}–{ref.end}
          </p>
          <button
            type="button"
            onClick={async () => {
              set("正在复核原文…");
              try {
                const current = await request<WindowResult>("ai-context", {
                  id,
                  evidence: locator(ref),
                });
                set(
                  current.evidence.digest === ref.digest &&
                    current.evidence.revision === ref.revision
                    ? current.text
                    : "原文已变化，请重新核对建模依据",
                );
              } catch {
                set("无法复核原文，请核对来源授权与可用性");
              }
            }}
          >
            回查建模原文
          </button>
          {quote && <p style={{ whiteSpace: "pre-wrap" }}>{quote}</p>}
        </>
      )}
      <details>
        <summary>生成记录</summary>
        <p>输入摘要 {ai.inputHash}</p>
        <p>输出摘要 {ai.outputHash}</p>
        {ai.catalog && <p>目录摘要 {ai.catalog.digest}</p>}
        {ref && <p>原文摘要 {ref.digest}</p>}
        {ai.applied && <code>{ai.applied.paths.join(" · ")}</code>}
      </details>
    </div>
  );
}
export function AiHistory({ id }: { id: string }) {
  const [items, set] = useState<{ run: string; ai: Generation }[]>();
  const [error, warn] = useState(false);
  return (
    <details
      onToggle={async (e) => {
        if (!e.currentTarget.open) return;
        set(undefined);
        warn(false);
        try {
          set(await request("ai-history", { id }));
        } catch {
          warn(true);
        }
      }}
    >
      <summary>AI 建模依据与采纳记录</summary>
      <p>
        {error
          ? "记录不可用，请核对权限"
          : !items
            ? "加载中…"
            : items.length
              ? "最近 10 次采纳记录。请对照当前草稿复核后续修改。"
              : "暂无 AI 采纳记录"}
      </p>
      {items?.map((x) => (
        <Provenance key={x.run} id={id} ai={x.ai} />
      ))}
    </details>
  );
}
