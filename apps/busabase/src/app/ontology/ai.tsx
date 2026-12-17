"use client";
import type {
  Generation,
  ModelEvidence,
  EvidenceMatch,
  SuggestionBasis,
} from "busabase-core/ontology/discovery";
import { useState } from "react";
import { request } from "./client";
import {KnowledgeSync} from "./wk-sync";
import { WeKnoraBrowser, type VerifiedWindow } from "./weknora-browser";

type WindowResult = VerifiedWindow;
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
  explain,
  catalogKind,
  initialSource,
  engine,
  revision,reload,
}: {
  id: string;
  model: string | null;
  connections: Connections;
  ready: boolean;
  scope: string;
  explain: (e: unknown) => string;
  catalogKind?: string;
  initialSource?: string;
  engine?:string;
  revision:number;
  reload:(message?:string)=>Promise<void>;
  perform: (work: () => Promise<void>) => Promise<void>;
  generate: (params: object, queued?: boolean) => Promise<void>;
}) {
  const [goal, setGoal] = useState("");
  const [advanced, deep] = useState(false);
  const [queued, queue] = useState(false);
  const [source, setSource] = useState(initialSource ?? "");
  const [doc, setDoc] = useState("");
  const [chunk, setChunk] = useState("");
  const [start, setStart] = useState(0);
  const [manual, setManual] = useState(false);
  const [windows, setWindows] = useState<WindowResult[]>([]);
  const [approved, approve] = useState("");
  const [pending, wait] = useState(false);
  const consentScope = JSON.stringify([
    scope,
    goal,
    advanced,
    queued,
    windows.map((w) => w.fingerprint),
  ]);
  const confirmed = approved === consentScope;
  const confirm = (yes: boolean) => approve(yes ? consentScope : "");
  const docs = connections.filter(
    (c) => c.ready && !c.disabled && ["doc", "weknora"].includes(c.kind),
  );
  const remote = docs.some((c) => c.id === source && c.kind === "weknora");
  function reset() {
    confirm(false);
  }
  function accept(values: WindowResult[]) {
    const next = [...windows, ...values];
    if (new Set(next.map((w) => w.fingerprint)).size !== next.length) throw Error("已添加同一片段");
    if (next.length > 4) throw Error("最多选择 4 个片段");
    reset();
    setWindows(next);
    setSource("");
    setDoc("");
    setChunk("");
    setStart(0);
    setManual(false);
  }
  if (!model)
    return (
      <p className="on-hint">
        本机 AI 未启用。请在服务端指定 ONTOLOGY_AI_MODEL 并启动本机 Ollama。仍可直接扫描目录。
      </p>
    );
  return (
    <>
      <div className="wk-engine">
        <strong>推理引擎 · {engine??"本机 Ollama"} / {model}</strong>
        <p>
          {catalogKind === "auto"
            ? "Auto-Ontology 只读提供目录。New Ontology 将目录和已核对的原文交给所选模型，不向目录服务导入或重置模型。"
            : catalogKind
              ? "使用所选目录和核对后的片段生成建议。"
              : "可单独描述业务，也可选取文档共同建模。"}
        </p>
      </div>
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
          disabled={windows.length === 4}
          value={source}
          onChange={(e) => {
            reset();
            setSource(e.target.value);
            setManual(false);
            setDoc("");
            setChunk("");
            setStart(0);
          }}
        >
          <option value="">
            {windows.length ? "继续添加文档（最多 4 个片段）" : "不附带原文"}
          </option>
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
            <>
              <label className="on-check">
                <input
                  type="checkbox"
                  checked={manual}
                  onChange={(e) => {
                    setManual(e.target.checked);
                    setDoc("");
                    setChunk("");
                    setStart(0);
                    reset();
                  }}
                />
                手动输入文档和分块 ID
              </label>
              {!manual && (
                <KnowledgeSync key={"sync-"+source} id={id} source={source} remaining={4-windows.length}
                  accept={accept} perform={perform} explain={explain} revision={revision} reload={reload}/>
              )}
              {!manual && (
                <WeKnoraBrowser
                  key={source}
                  id={id}
                  source={source}
                  explain={explain}
                  perform={perform}
                  mode={{ kind: "model", remaining: 4 - windows.length, accept }}
                />
              )}
            </>
          )}
          {remote && manual && (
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
          {(!remote || manual) && (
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
                    const result = await request<WindowResult>("ai-context", {
                      id,
                      evidence: {
                        source,
                        document: doc.trim() || undefined,
                        chunk: chunk.trim() || undefined,
                        start,
                      },
                    });
                    accept([result]);
                  })
                }
              >
                核对原文
              </button>
            </div>
          )}
        </>
      )}
      {windows.map((context, index) => (
        <div className="on-card" key={context.fingerprint}>
          <div className="on-line">
            <strong>
              文档 {index + 1} ·{" "}
              {docs.find((c) => c.id === context.evidence.source)?.name ?? "来源不可用"}
              {context.title && " · " + context.title}
            </strong>
            {context.change && (
              <small className="on-badge">
                {
                  { new: "近期未采纳", unchanged: "与上次一致", changed: "原文有更新" }[
                    context.change
                  ]
                }
              </small>
            )}
            <button
              type="button"
              onClick={() => {
                reset();
                setWindows(windows.filter((w) => w !== context));
              }}
            >
              移除片段
            </button>
          </div>
          <small>
            位置 {context.evidence.start}–{context.evidence.end}{" "}
            {context.evidence.truncated ? " · 已截取片段" : ""}
            {(context.partialStart || context.partialEnd) && " · 建模将跳过边界处的残句，必要时请重新选择起点。"}
          </small>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{context.text}</p>
        </div>
      ))}
      <label className="on-check">
        <input type="checkbox" checked={advanced} onChange={(e) => deep(e.target.checked)} />
        深度复核 · 用所选模型再次分析别名、复合键、关系方向和跨文档冲突
      </label>
      <label className="on-check">
        <input type="checkbox" checked={queued} onChange={(e) => queue(e.target.checked)} />
        后台生成 · 加密保存任务输入，可在建模建议页查看进度和取消
      </label>
      {queued && <p>已启动后台进程时可以关闭页面。否则请保留本页，等待浏览器推进任务。</p>}
      <label className="on-check">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={!!source}
          onChange={(e) => confirm(e.target.checked)}
        />
        确认将需求、所选目录的名称与类型、已核对的片段交给{engine??"本机 Ollama"} · {model}
      </label>
      <p>不发送表内记录。请先核对文档中的敏感信息。生成结果需要逐项选择、校验和审阅。</p>
      <button
        className="primary"
        type="button"
        disabled={
          !ready ||
          !confirmed ||
          !goal.trim() ||
          !!source ||
          windows.some((w) => !docs.some((c) => c.id === w.evidence.source))
        }
        onClick={async () => {
          wait(true);
          try {
            await generate(
              {
                goal,
                advanced,
                consent: true,
                documents: windows.length
                  ? windows.map((w) => ({ ...locator(w.evidence), fingerprint: w.fingerprint }))
                  : undefined,
              },
              queued,
            );
          } finally {
            wait(false);
          }
        }}
      >
        {pending ? "本机正在处理…" : queued ? "提交后台建模任务" : "生成 AI 建模建议"}
      </button>
    </>
  );
}

function documents(ai: Generation) {
  return ai.documents ?? (ai.evidence ? [ai.evidence] : []);
}
function Passage({
  id,
  reference,
  match,
  title,
}: {
  id: string;
  reference: ModelEvidence;
  match?: EvidenceMatch;
  title: string;
}) {
  const [quote, set] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          set("正在回查…");
          try {
            const now = await request<WindowResult>("ai-context", {
              id,
              evidence: locator(reference),
            });
            const e = now.evidence;
            if (
              e.digest !== reference.digest ||
              e.revision !== reference.revision ||
              e.chunk !== reference.chunk ||
              e.document !== reference.document ||
              e.start !== reference.start ||
              e.end !== reference.end
            ) {
              set("原文已变化，请重新核对建模依据");
              return;
            }
            set(match ? now.text.slice(match.start - e.start, match.end - e.start) : now.text);
          } catch {
            set("无法复核原文，请核对来源授权与可用性");
          }
        }}
      >
        {title}
      </button>
      {quote && (
        <p className="oi-quote" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {quote}
        </p>
      )}
    </>
  );
}
export function BasisDetails({
  id,
  ai,
  basis,
}: {
  id: string;
  ai: Generation;
  basis: SuggestionBasis;
}) {
  const refs = documents(ai);
  return (
    <details>
      <summary>
        {basis.column ? "目录映射 · " : ""}
        {basis.matches.length ? `原文定位 ${basis.matches.length} 处` : "无直接文字匹配"}
      </summary>
      {basis.column && <small style={{ overflowWrap: "anywhere" }}>来源标识 {basis.column}</small>}
      {basis.confidence&&<p>依据评分 {basis.confidence.score}/100 · {basis.confidence.reasons.join("，")}</p>}
      {!!basis.related?.length&&<p>可能同义或重名 · {basis.related.join("、")}，请核对实体和属性。</p>}
      {basis.dependencies?.map(d=><p key={d.column+d.label}>关联目录 · {d.label} · <code>{d.column}</code></p>)}
      {basis.rules?.map(r=><p key={[r.match.index,r.match.start,r.label].join("/")}>
        {r.status==="conflict"?"需复核":"原文规则"} · {r.label} · 文档 {r.match.index+1} · {r.match.start}–{r.match.end}
      </p>)}
      {basis.matches.map((match) => {
        const ref = refs[match.index];
        if (!ref) return null;
        const tone = { positive: "提及", negative: "否定", uncertain: "不确定" }[match.polarity];
        return (
          <div key={match.index + "-" + match.start}>
            <Passage
              id={id}
              reference={ref}
              match={match}
              title={`文档 ${match.index + 1} · ${match.semantic ? "语义匹配 · " : ""}${tone} · ${match.start}–${match.end}`}
            />
          </div>
        );
      })}
    </details>
  );
}
function CheckInputs({ id, run }: { id: string; run: string }) {
  const [state, set] = useState("");
  const [busy, wait] = useState(false);
  const [changed, mark] = useState(false);
  const names = { changed: "已变化", unchanged: "与采纳时一致", unavailable: "当前无法核验" };
  async function verify() {
    wait(true);
    set("");
    mark(false);
    try {
      const result = await request<{ changes: { label: string; state: keyof typeof names }[] }>(
        "ai-recheck",
        { id, run },
      );
      mark(result.changes.some((x) => x.state !== "unchanged"));
      set(result.changes.map((x) => x.label + " · " + names[x.state]).join("　"));
    } catch {
      mark(true);
      set("无法检查来源，请核对授权和连接状态。");
    } finally {
      wait(false);
    }
  }
  return (
    <div>
      <button className="outline" type="button" disabled={busy} onClick={verify}>
        {busy ? "检查中…" : "检查来源变化"}
      </button>
      {state && (
        <div role="status" className={changed ? "oi-alert" : "oi-message"}>
          {state}
          {changed && <p>请重新核对来源，再生成差异建议。已发布版本保持不变。</p>}
        </div>
      )}
    </div>
  );
}
export function Provenance({ id, ai, run }: { id: string; ai: Generation; run?: string }) {
  const refs = documents(ai);
  const applied = new Set(ai.applied?.paths.map((p) => p.split("/")[0]));
  return (
    <div className="on-card" style={{ overflowWrap: "anywhere" }}>
      <strong>
        {ai.provider} · {ai.model}
      </strong>
      {!!ai.corrections?.length&&<p>已保留人工修正 · {ai.corrections.join("、")}</p>}
      {ai.catalogs?.map((x,i)=><p key={x.source}>附加目录 {i+1} · {x.kind} · {x.digest}</p>)}
      {ai.catalog?.kind && (
        <p>
          结构来源 ·{" "}
          {
            {
              auto: "Auto-Ontology 只读目录",
              base: "工作区 Base",
              postgres: "PostgreSQL 只读目录",
            }[ai.catalog.kind]
          }
        </p>
      )}
      {ai.applied && (
        <p>
          修订 {ai.applied.revision} · {ai.applied.actor} 采纳 {ai.applied.paths.length} 项
        </p>
      )}
      {run && (refs.length > 0 || ai.catalog) && <CheckInputs id={id} run={run} />}
      {refs.map((ref, index) => (
        <div key={ref.source + ref.chunk + ref.start}>
          <p>
            文档 {index + 1} · {ref.document} · 分块 {ref.chunk} · 位置 {ref.start}–{ref.end}
          </p>
          <Passage
            id={id}
            reference={ref}
            title={refs.length > 1 ? "回查建模原文 " + (index + 1) : "回查建模原文"}
          />
        </div>
      ))}
      {!!refs.length && (
        <p>
          原文定位包含名称匹配{ai.analysis ? "与 AI 语义建议" : ""}。请核对语境、否定词和统计口径。
        </p>
      )}
      {ai.basis?.some(b=>b.rules?.length)&&
        <p>本地核对了 {ai.basis.filter(b=>b.rules?.length).length} 项模型定义的原文规则，展开对应项可查看目录和原句。</p>}
      {ai.analysis && (
        <div>
          <strong>语义复核 · 补充定位 {ai.analysis.matches} 处</strong>
          {ai.analysis.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}
      {ai.applied && ai.offered !== undefined && (
        <p>
          可选建议 {ai.offered} 项 · 采纳 {ai.applied.paths.length} 项{" "}
          {ai.applied.reason && " · " + ai.applied.reason}
        </p>
      )}
      {!!ai.feedback?.length && (
        <details>
          <summary>采纳后修改 · {ai.feedback.length} 项</summary>
          {ai.feedback.map((f) => (
            <p key={JSON.stringify(f)}>
              {f.label} · {f.field}　{f.proposed || "空"} → {f.current || "空"}
            </p>
          ))}
        </details>
      )}
      {!ai.applied && ai.basis?.some((b) => b.conflict) && (
        <p className="oi-alert">存在文档冲突，采纳前需逐项复核。</p>
      )}
      {ai.applied &&
        ai.basis
          ?.filter((b) => applied.has(b.id))
          .map((b) => (
            <div key={b.id}>
              <strong>{b.label}</strong>
              {b.conflict && (
                <p>
                  {b.conflict} ·{" "}
                  {ai.applied?.acknowledged?.includes(b.id) ? "已人工确认" : "待确认"}
                </p>
              )}
              <BasisDetails id={id} ai={ai} basis={b} />
            </div>
          ))}
      <details>
        <summary>生成记录</summary>
        <p>输入摘要 {ai.inputHash}</p>
        <p>输出摘要 {ai.outputHash}</p>
        {ai.analysis && <p>语义复核摘要 {ai.analysis.output}</p>}
        {ai.catalog && <p>目录摘要 {ai.catalog.digest}</p>}
        {refs.map((ref) => (
          <p key={ref.source + ref.chunk + ref.start}>原文摘要 {ref.digest}</p>
        ))}
        {ai.applied && <code>{ai.applied.paths.join(" · ")}</code>}
      </details>
    </div>
  );
}
export function AiHistory({ id,version }: { id: string;version?:number }) {
  const [standard,edit]=useState("");
  const [page,turn]=useState(1);
  async function load(page:number){
    set(undefined);
    warn(false);
    try{
      set(await request("ai-history",{id,version,page,standard:standard.trim()?standard.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):undefined}));
      turn(page);
    }catch{warn(true)}
  }
  const [items, set] = useState<{ run: string; ai: Generation; evaluation?:{precision:number|null;recall:number|null;adoption:number|null;missing:string[];extra:string[]}; adjustments?:import("busabase-core/ontology/discovery").Proposal["adjustments"] }[]>();
  const percent=(v:number|null)=>v===null?"无分母":(v*100).toFixed(1)+"%";
  const [error, warn] = useState(false);
  return (
    <details
      onToggle={async (e) => {
        if (e.target!==e.currentTarget||!e.currentTarget.open) return;
        await load(1);
      }}
    >
      <summary>{version?"v"+version+" 发布时的建模依据":"AI 建模依据与采纳记录"}</summary>
      <details><summary>用标准样本评估</summary>
       <label>预期定义，每行一项<textarea value={standard} onChange={e=>edit(e.target.value)} placeholder={"对象/采购明细\n属性/采购明细/订单号/text/键/必填\n指标/采购总额/采购明细/金额/sum"}/></label>
       <button type="button" disabled={!standard.trim()} onClick={()=>load(page)}>评估本页建议</button>
      </details>
      <p>
        {error
          ? "记录不可用，请核对权限"
          : !items
            ? "加载中…"
            : items.length
              ? version?"截至本版提交时的历次采纳，与本版定义对照。":"请对照当前草稿复核后续修改。"
              : page>1?"已到最后一页":"暂无 AI 采纳记录"}
      </p>
      {(page>1||items?.length===10)&&<div className="on-line">
        <button type="button" disabled={page===1} onClick={()=>load(page-1)}>上一页采纳记录</button>
        <small>第 {page} 页</small>
        <button type="button" disabled={items?.length!==10} onClick={()=>load(page+1)}>下一页采纳记录</button>
      </div>}
      {items?.map((x) => (
        <div key={x.run}>
          {x.evaluation&&<p>精确率 {percent(x.evaluation.precision)} · 召回率 {percent(x.evaluation.recall)} · 采纳率 {percent(x.evaluation.adoption)} · 缺失 {x.evaluation.missing.length} 项 · 多出 {x.evaluation.extra.length} 项</p>}
          <Provenance id={id} ai={x.ai} run={x.run} />
          {x.adjustments?.map(a=><details key={a.revision}>
            <summary>文档规则修订 · 草稿 {a.revision} · {a.fields.length} 项</summary>
            <p>采纳人 {a.actor} · 文档 {a.evidence.document} · 分块 {a.evidence.chunk} · 修订 {a.evidence.revision}</p>
            {a.fields.map(f=><p key={f.path}>{f.path} · {f.before} → {f.after} · 原文 {f.start}–{f.end}</p>)}
            <small>同步任务 {a.job} · 原文摘要 {a.evidence.digest}</small>
          </details>)}
        </div>
      ))}
    </details>
  );
}
