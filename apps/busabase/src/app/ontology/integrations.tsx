"use client";
import type { Delta, Proposal } from "busabase-core/ontology/discovery";
import type { Claim, Evidence, Suggestion } from "busabase-core/ontology/knowledge";
import { propsOf } from "busabase-core/ontology/model";
import { Download, FileSearch, Plus, RefreshCw, SearchCheck, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Info, request } from "./client";
import { AiOptions, BaseSample, BasisDetails, Provenance } from "./ai";
import {WeKnoraBrowser} from "./weknora-browser";
import {lookup} from "./instance-picker";
import "./integrations.css";

type Job = {
  id: string;
  source: string;
  state: string;
  version: number;
  checkpoint: number;
  warnings: string[];
  error?: string;
  until: string | null;
};
type Sources = {
  inference?:{id:string;provider:string;model:string;host:string;receiver:string}[];
  aiModel:string|null;
  docs: { id: string; name: string }[];
  connections: { id: string; name: string; kind: string; disabled: boolean; ready: boolean; databaseName?: string;queryOnly?:boolean }[];
  registry: { id: string; kind: string; configured: boolean; scopes: string[] }[];
  jobs: Job[];
};
type Candidate = {
  id: string;
  status: string;
  source: string;
  claim: Claim;
  conflict: boolean;
  evidence: Evidence;
  text: string;
  reason?: string;
  cr: string | null;
};
type Results = {
  items: Candidate[];
  facts: { claim: Claim; conflict: boolean; evidence: string[] }[];
  incomplete: boolean;
};
type Sample = {
  samples: {
    chunk: string;
    method: string;
    start: number;
    text: string;
    matches: Suggestion[];
    truncated: boolean;
  }[];
  warnings: string[];
  total: number;
};
type Run = {
  run: string;
  report: Proposal;
  hash: string;
  changes: Delta[];
  locks: string[];
  ignored: string[];
};
type Props = { info: Info; discovery: boolean; reload: (message?:string) => Promise<void>; dirty: boolean; canExport:boolean;modeler:boolean };
type Shared = Props & {
  data: Sources;
  refresh: () => Promise<void>;
  perform: (work: () => Promise<void>) => Promise<void>;
  notice: (s: string) => void;
  busy: boolean;
};
const toggle = (all: string[], k: string) =>
  all.includes(k) ? all.filter((x) => x !== k) : [...all, k];
const split = (s: string) =>
  s
    .split(/[,，、\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
const errors: Record<string, string> = {
  AI_DISABLED:"本机 AI 未启用，请配置 ONTOLOGY_AI_MODEL",
  AI_LIMIT:"请选择至多 12 类对象并缩短需求或文档片段",
  AI_UNAVAILABLE:"本机 Ollama 不可用，请核对模型和服务状态",
  AI_TIMEOUT:"推理超时，请缩小范围后重试",
  AI_INVALID:"建议结构无效，请明确对象名、业务键和关联方向后重试",
  AI_SCOPE:"建议引用了未提供的对象或属性，请按目录原名描述需求",
  DOCUMENT_REQUIRED:"找不到可读片段，请核对文档、分块和起始位置",
  DOCUMENT_INACTIVE:"文档未解析完成、已停用或被删除，请刷新目录",
  SCOPE_DENIED: "授权范围不足或来源已撤权",
  SOURCE_DISABLED: "来源已停用",
  SOURCE_CHANGED: "扫描期间表内数据已变化，请重新扫描",
  SOURCE_UNAVAILABLE: "来源暂时无法访问",
  BAD_CONFIGURATION: "请检查服务端连接配置",
  COMPILING: "远端正在编译，请稍后重试",
  GRAPH_DISABLED: "图已关闭，已转为分块检索",
  SERVICE_UNAVAILABLE: "图服务暂不可用",
  NO_GRAPH_HITS: "图无命中，已查询分块",
  TRUNCATED: "部分结果已截断",
  BAD_CONTRACT: "远端响应与接口约定不符",
  BAD_DOCUMENT: "文件格式、字段或结构无效",
  UNSAFE_YAML: "不支持别名、标签或过深的文件",
  BAD_DIGEST: "文件摘要不符",
  TOO_LARGE: "文件大小超出范围",
  DEPENDENCY_REQUIRED: "缺少父类、关系端点或指标依赖",
  PROFILE_LIMIT: "目录超出画像上限",
  READ_ONLY_REQUIRED: "请使用专用只读账号",
  QUERY_REQUIRED: "请输入关键词或指定文档",
  VERSION_CHANGED: "发布版本已更新，请重建任务",
  EVIDENCE_CHANGED: "原文已更新，请重新抽取",
  PARENT_REQUIRED: "导出范围需要包含父类",
  ID_COLLISION: "标识与已有定义冲突",
};
const explain = (e: unknown) => {
  const code = e instanceof Error ? e.message : String(e);
  return errors[code] ?? code;
};
const stateNames: Record<string, string> = {
  queued: "等待执行",
  running: "执行中",
  failed: "失败",
  done: "完成",
  cancelled: "已取消",
  pending: "待裁决",
  review: "待复核",
  approved: "已确认",
  rejected: "已拒绝",
  positive: "肯定",
  negative: "否定",
  uncertain: "不确定",
  add: "新增",
  update: "来源更新",
  manual: "本地已改",
  conflict: "冲突",
  locked: "已锁定",
  ignored: "已忽略",
  missing: "来源缺失",
};
const title = (key: string) => stateNames[key] ?? key;
const kinds: Record<string, string> = {
  doc: "工作区文档",
  weknora: "WeKnora",
  auto: "Auto-Ontology",
  postgres: "PostgreSQL",
};
type PgAccess={choices:{concept:string;name:string;fields:{key:string;column:string}[]}[];selected:string[]};
function PgGrant({id,source,perform,notice}:{id:string;source:string;perform:Shared["perform"];notice:Shared["notice"]}){
  const [data,set]=useState<PgAccess>();
  return <details onToggle={e=>{if(e.currentTarget.open)void perform(async()=>set(await request<PgAccess>("pg-controls",{id,source})))}}>
    <summary>管理表列授权</summary>
    {data&&<>
      <p>取消整表全部列即可停止读取。业务键和必填字段缺失时暂停来源。</p>
      {data.choices.map(t=><fieldset key={t.concept}>
        <legend>{t.name}</legend>
        <label className="on-check"><input type="checkbox" checked={t.fields.every(f=>data.selected.includes(f.key))} onChange={e=>set({...data,selected:e.target.checked?[...new Set([...data.selected,...t.fields.map(f=>f.key)])]:data.selected.filter(k=>!t.fields.some(f=>f.key===k))})}/>整表 {t.name}</label>
        {t.fields.map(f=><label className="on-check" key={f.key}><input type="checkbox" checked={data.selected.includes(f.key)} onChange={()=>set({...data,selected:toggle(data.selected,f.key)})}/>{t.name}.{f.column}</label>)}
      </fieldset>)}
      <button type="button" onClick={()=>perform(async()=>{set(await request<PgAccess>("pg-grant",{id,source,columns:data.selected}));notice("已更新查询授权，请重新生成查询计划")})}>保存表列范围</button>
    </>}
  </details>
}
export function Integrations(props: Props) {
  const [data, set] = useState<Sources>(),
    [busy, wait] = useState(false),
    [msg, notice] = useState(""),
    [error, warn] = useState("");
  const { id } = props.info.model;
  const refresh = useCallback(async () => set(await request<Sources>("sources", { id })), [id]);
  const perform = useCallback(async (work: () => Promise<void>) => {
    wait(true);
    notice("");
    warn("");
    try {
      await work();
    } catch (e) {
      warn(explain(e));
    } finally {
      wait(false);
    }
  }, []);
  useEffect(() => {
    void perform(refresh);
  }, [perform, refresh]);
  const common = data && { ...props, data, refresh, perform, notice, busy };
  return (
    <section className="on-content on-integrations">
      <header className="on-line">
        <h2>{props.discovery ? "建模建议" : "文档与证据"}</h2>
        <div className="on-spacer" />
        <button type="button" className="outline" disabled={busy} onClick={() => perform(refresh)}>
          <RefreshCw size={15} />
          刷新来源
        </button>
      </header>
      {error && (
        <div role="alert" className="oi-alert">
          {error}
        </div>
      )}
      {msg && (
        <p role="status" className="oi-message">
          {msg}
        </p>
      )}
      {common && (
        <div className="oi-grid">
          <aside>
            <SourcePanel {...common} />
          </aside>
          <div>{props.discovery ? props.modeler?<Discovery {...common} />:<p>当前角色仅可管理授权范围内的来源或导出。生成建议需要建模权限。</p> : <Knowledge {...common} />}</div>
        </div>
      )}
    </section>
  );
}
function SourcePanel({ data, info, discovery, perform, refresh, notice, busy, canExport }: Shared) {
  const { id } = info.model;
  const [profile, choose] = useState(""),
    [scope, pick] = useState(""),
    [name, rename] = useState(""),
    [body, edit] = useState("");
  const profiles = data.registry.filter((x) =>
    discovery ? ["auto", "postgres"].includes(x.kind) : x.kind === "weknora",
  );
  const current = profiles.find((x) => x.id === profile);
  const label = current?.kind === "auto" ? "数据库名称" : current?.kind === "postgres" ? "Schema" : "知识库 ID";
  const [catalog,setCatalog]=useState<{id:string;name:string}[]>([]);
  const add = () =>
    perform(async () => {
      let doc = scope;
      if (!current && scope === "new")
        doc = (await request<{ doc: string }>("doc-create", { id, name, data: body })).doc;
      const config = current
        ? {
            kind: current.kind,
            profile,
            [current.kind === "auto" ? "database" : current.kind === "postgres" ? "schema" : "kb"]:
              scope,
          }
        : { kind: "doc", doc };
      await request("source-add", { id, name, config });
      edit("");
      rename("");
      pick("");
      await refresh();
      notice("来源已登记，可测试读取");
    });
  return (
    <>
      <div className="on-card">
        <h3>来源管理</h3>
        {data.connections
          .filter((c) =>
            discovery ? ["auto", "postgres"].includes(c.kind) : ["doc", "weknora"].includes(c.kind),
          )
          .map((c) => (
            <div key={c.id} className="oi-source">
              <strong>{c.name}</strong>
              {c.queryOnly&&data.registry.length>0&&<PgGrant id={id} source={c.id} perform={perform} notice={notice}/>}
              <p>
                {kinds[c.kind]} {c.databaseName} · {c.disabled ? "已停用" : c.ready ? "已配置" : "授权或配置不可用"}
              </p>
              <button
                type="button"
                disabled={busy || !c.ready}
                className="outline"
                onClick={() =>
                  perform(async () =>
                    notice(
                      (await request<{ capability: string }>("source-probe", { id, source: c.id }))
                        .capability,
                    ),
                  )
                }
              >
                测试读取
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  perform(async () => {
                    await request("source-toggle", { id, source: c.id, disabled: !c.disabled });
                    await refresh();
                  })
                }
              >
                {c.disabled ? "启用" : "停用"}
              </button>
            </div>
          ))}
        {(!discovery || profiles.length > 0) && (
          <fieldset disabled={busy}>
            <label>
              来源类型
              <select
                value={profile}
                onChange={(e) => {
                  const selected = e.target.value;
                  choose(selected);
                  pick("");
                  setCatalog([]);
                  if(profiles.some(p=>p.id===selected && p.kind==="auto")) {
                    void perform(async()=>{
                      const result=await request<{databases:{id:string;name:string}[]}>("auto-databases",{id,profile:selected});
                      setCatalog(result.databases);
                    });
                  }
                }}
              >
                {discovery ? (
                  <option value="">选择服务端连接</option>
                ) : (
                  <option value="">工作区文档</option>
                )}
                {profiles.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.configured}>
                    {kinds[p.kind]} · {p.id}
                    {!p.configured ? "（未配置凭据）" : ""}
                  </option>
                ))}
              </select>
            </label>
            {current ? (
              <label>
                {label}
                <select value={scope} onChange={(e) => pick(e.target.value)}>
                  <option value="">选择授权范围</option>
                  {current.kind==="auto" ? catalog.map(db=><option key={db.id} value={db.id}>{db.name}</option>) : current.scopes.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            ) : (
              !discovery && (
                <label>
                  文档
                  <select value={scope} onChange={(e) => pick(e.target.value)}>
                    <option value="">选择工作区文档</option>
                    <option value="new">新建私有 Doc</option>
                    {data.docs.map((d) => (
                      <option value={d.id} key={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              )
            )}
            <label>
              来源名称
              <input
                maxLength={100}
                placeholder="例如 来料质检记录"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            {!current && scope === "new" && (
              <label>
                文档正文
                <textarea
                  rows={5}
                  maxLength={180000}
                  value={body}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
            )}
            <button
              type="button"
              className="outline"
              disabled={!name.trim() || !scope || (!current && scope === "new" && !body.trim())}
              onClick={add}
            >
              <Plus size={14} />
              添加来源
            </button>
          </fieldset>
        )}
        <p>
          <small>
            <Link href={"/ontology/integrations?node=" + encodeURIComponent(id)}>管理第三方集成 →</Link>
          </small>
        </p>
      </div>
      {discovery && canExport && <ExportPanel info={info} perform={perform} busy={busy} />}
    </>
  );
}
function Knowledge({ info, data, refresh, perform, busy, notice }: Shared) {
  const [lookups,setLookups]=useState<Info["live"]["rows"]>([]);
  const { id, active } = info.model,
    live = info.history.find((x) => x.version === active)?.body;
  const [results, show] = useState<Results>(),
    [sample, preview] = useState<Sample>(),
    [query, search] = useState(""),
    [docs, docsSet] = useState(""),
    [examples, example] = useState("");
  const [terms, alias] = useState<Record<string, string>>({}),
    [predicates, select] = useState(live?.relations.map((r) => r.id) ?? []),
    [source, pick] = useState("");
  const [reason, explainWhy] = useState(""),
    [selected, mark] = useState<string[]>([]),
    [decisions, choose] = useState<Record<string, Partial<Claim>>>({}),
    [error, warn] = useState("");
  const options = data.connections.filter((c) => c.ready && !c.disabled && ["doc", "weknora"].includes(c.kind));
  const [browsing,browse]=useState(false);
  const current = source ? options.find((x) => x.id === source) : options[0];
  const generation = useRef(0);
  const load = useCallback(async () => {
    const serial = ++generation.current;
    show(undefined);
    preview(undefined);
    warn("");
    if (!active) return;
    try {
      const next = await request<Results>("candidates", { id });
      if(info.live.counts){
        const rows=await lookup(info,[...next.items,...next.facts].flatMap(({claim:c})=>[c.subject,c.object,...c.left,...c.right]));
        if(generation.current===serial)setLookups(rows);
      }
      if (generation.current === serial) show(next);
    } catch (e) {
      if (generation.current === serial) warn(explain(e));
    }
  }, [id, active,info]);
  // Fresh permission and hash checks after each source change and when returning to the page.
  useEffect(() => {
    const allowed = new Set(data.connections.filter((c) => c.ready&&!c.disabled).map((c) => c.id));
    if(source&&!allowed.has(source)){
      pick("");docsSet("");search("");browse(false);
    }
    mark([]);
    choose({});
    void load();
    const focus = () => {
      void load();
    };
    window.addEventListener("focus", focus);
    return () => {
      generation.current++;
      window.removeEventListener("focus", focus);
    };
  }, [load, data,source]);
  const queued = data.jobs.find((j) => ["queued", "running"].includes(j.state));
  useEffect(() => {
    if (!queued) return;
    let stop = false;
    const tick = setTimeout(
      async () => {
        try {
          await request("job-step", { id, job: queued.id });
          if (!stop) await refresh();
        } catch (e) {
          if (!stop) warn(explain(e));
        }
      },
      queued.state === "queued" ? 100 : 2500,
    );
    return () => {
      stop = true;
      clearTimeout(tick);
    };
  }, [queued, refresh, id]);
  if (!live)
    return (
      <div className="on-card">
        <h3>先发布模型</h3>
        <p>为两个业务对象建立关系、发布版本并录入实例后，即可按业务键从文档中找出关系候选。</p>
      </div>
    );
  const template = {
    predicates,
    query,
    examples,
    documents: split(docs),
    terms: Object.fromEntries(Object.entries(terms).map(([k, v]) => [k, split(v)])),
  };
  const extract = (trial: boolean) =>
    perform(async () => {
      const p = { id, version: active, source: current?.id, template };
      if (trial) {
        preview(await request<Sample>("extract-preview", p));
        return;
      }
      await request("extract-run", { ...p, key: crypto.randomUUID() });
      await refresh();
    });
  function entity(key: string) {
    const row = (info.live.counts?lookups:info.live.rows).find((x) => x.id === key),
      c = live?.concepts.find((x) => x.id === row?.concept);
    return row && c && live
      ? c.label +
          " " +
          propsOf(live, c)
            .filter((p) => p.key)
            .map((p) => row.values[p.id])
            .join(" / ")
      : "未匹配";
  }
  const describe = (c: Claim) =>
    [
      entity(c.subject),
      live.relations.find((x) => x.id === c.predicate)?.label,
      entity(c.object),
    ].join(" → ");
  const decide = (ids: string[], verdict: string) =>
    perform(async () => {
      const failed: string[] = [],
        reasons: string[] = [];
      for (const candidate of ids) {
        const item = results?.items.find((x) => x.id === candidate);
        try {
          if (verdict === "approve")
            await request("candidate-approve", { id, candidate, cr: item?.cr, reason });
          else
            await request("candidate-decide", {
              id,
              candidate,
              verdict,
              reason,
              ...decisions[candidate],
            });
        } catch (e) {
          failed.push(candidate);
          reasons.push(explain(e));
        }
      }
      await load();
      mark(failed);
      if (!failed.length) explainWhy("");
      notice(
        "处理成功 " +
          (ids.length - failed.length) +
          " 条" +
          (failed.length
            ? "，失败 " + failed.length + " 条 · " + [...new Set(reasons)].join("，")
            : ""),
      );
    });
  const valid =
    !!current &&
    predicates.length > 0 &&
    (current.kind === "doc" || !!(query.trim() || docs.trim()));
  return (
    <>
      <fieldset className="on-card" disabled={busy}>
        <h3>
          抽取模板　<span className="on-badge">已发布 v{active}</span>
        </h3>
        <label>
          证据来源
          <select
            value={current?.id ?? ""}
            onChange={(e) => {
              pick(e.target.value);
              docsSet("");
              search("");
              browse(false);
              preview(undefined);
            }}
          >
            <option value="" disabled>
              先添加或启用文档来源
            </option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {current?.kind === "weknora" && (
          <>
            <button className="outline" type="button" onClick={()=>browse(!browsing)}>{browsing?"收起文档目录":"浏览知识库文档"}</button>
            {browsing&&<WeKnoraBrowser key={current.id} id={id} source={current.id} explain={explain}
                mode={{kind:"facts",selected:split(docs),select:ids=>{pick(current.id);docsSet(ids.join(","));preview(undefined)}}}/>}
            <label>
              图谱检索词
              <input value={query} onChange={(e) => search(e.target.value)} />
            </label>
            <label>
              指定文档 ID（逗号分隔，优先于检索）
              <input value={docs} onChange={(e) => {pick(current.id);docsSet(e.target.value);preview(undefined)}} />
            </label>
          </>
        )}
        <strong>允许抽取的关系</strong>
        {!live.relations.length && <p>请先定义并发布关系。</p>}
        {live.relations.map((r) => (
          <div key={r.id} className="oi-pair">
            <label className="on-check">
              <input
                type="checkbox"
                checked={predicates.includes(r.id)}
                onChange={() => select(toggle(predicates, r.id))}
              />
              {r.label} / {r.inverse}
            </label>
            <input
              aria-label={r.label + "同义词"}
              value={terms[r.id] ?? ""}
              placeholder="同义词，用逗号分隔"
              onChange={(e) => alias({ ...terms, [r.id]: e.target.value })}
            />
          </div>
        ))}
        <label>
          业务示例（随任务保存，供复核参考）
          <input value={examples} onChange={(e) => example(e.target.value)} maxLength={1200} />
        </label>
        <div className="on-line">
          <button type="button" className="outline" disabled={!valid} onClick={() => extract(true)}>
            <FileSearch size={15} />
            试抽取
          </button>
          <button
            type="button"
            className="primary"
            disabled={!valid}
            onClick={() => extract(false)}
          >
            <Send size={15} />
            生成候选
          </button>
        </div>
        {sample && (
          <div className="oi-source">
            <strong>命中 {sample.total} 块 · 预览前两块</strong>{" "}
            {sample.warnings.map(explain).join("，")}
            {sample.samples.map((s) => (
              <div key={s.chunk}>
                <small>
                  {s.method} · {s.chunk}
                  {s.truncated ? " · 部分结果" : ""}
                </small>
                <p className="oi-quote">
                  {s.matches.length ? (
                    <>
                      {s.text.slice(0, s.matches[0].start - s.start)}
                      <mark>
                        {s.text.slice(s.matches[0].start - s.start, s.matches[0].end - s.start)}
                      </mark>
                      {s.text.slice(s.matches[0].end - s.start)}
                    </>
                  ) : (
                    s.text
                  )}
                </p>
                {!s.matches.length && <p>片段中未匹配到业务关系</p>}
                {s.matches.map((m) => (
                  <p key={m.start + m.claim.predicate}>
                    {title(m.claim.polarity)} · {describe(m.claim)} {m.claim.issue}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}
      </fieldset>
      {data.jobs.length > 0 && (
        <details className="on-card" open>
          <summary>抽取任务 · 当前显示最近 {data.jobs.length} 条</summary>
          {data.jobs.map((j) => (
            <div className="on-line" key={j.id}>
              <strong>{data.connections.find((c) => c.id === j.source)?.name}</strong>v{j.version} ·{" "}
              {title(j.state)} · 已读 {j.checkpoint} 块{" "}
              <small>
                {j.warnings.map(explain).join(" ")} {j.error && explain(j.error)}
              </small>
              {j.state !== "done" && (
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      await request(
                        ["failed", "cancelled"].includes(j.state) ? "job-retry" : "job-cancel",
                        { id, job: j.id },
                      );
                      await refresh();
                    })
                  }
                >
                  {["failed", "cancelled"].includes(j.state) ? "从检查点重试" : "取消任务"}
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      <fieldset className="on-card" disabled={busy}>
        <div className="on-line">
          <h3>候选箱与事实</h3>
          <div className="on-spacer" />
          <button type="button" className="outline" onClick={load}>
            回查原文
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {results?.incomplete && <p>部分来源不可核验或超出读取上限，相关证据已隐藏。</p>}
        {results && (
          <>
            <p>已确认 {results.facts.length} 条事实 · 每次读取均复核来源</p>
            {results.facts.map((f) => (
              <div key={f.evidence[0]} className="oi-message">
                {title(f.claim.polarity)} · {describe(f.claim)}　{f.evidence.length} 份证据{" "}
                {f.conflict && " · 存在相反证据"}
              </div>
            ))}
            <label>
              裁决理由（拒绝、撤回或消歧时必填）
              <input value={reason} maxLength={500} onChange={(e) => explainWhy(e.target.value)} />
            </label>
            {selected.length > 0 && (
              <div className="on-line">
                已选 {selected.length} 条
                <button
                  type="button"
                  className="outline"
                  onClick={() => decide(selected, "accept")}
                >
                  逐条送审
                </button>
                <button
                  type="button"
                  disabled={!reason.trim()}
                  onClick={() => decide(selected, "reject")}
                >
                  逐条拒绝
                </button>
              </div>
            )}
            {results.items.map((x) => {
              const c = x.claim,
                d = decisions[x.id] ?? {},
                e = x.evidence;
              return (
                <article key={x.id} className="oi-source">
                  <div className="on-line">
                    {x.status === "pending" && (
                      <input
                        aria-label={"选择 " + describe(c)}
                        type="checkbox"
                        checked={selected.includes(x.id)}
                        onChange={() => mark(toggle(selected, x.id))}
                      />
                    )}
                    <span className="on-badge">{title(x.status)}</span>
                    <strong>
                      {title(c.polarity)} · {describe(c)}
                    </strong>
                    {x.conflict && <b className="oi-alert">相反证据</b>}
                  </div>
                  <p className="oi-quote">
                    <mark>{x.text}</mark>
                  </p>
                  <small>
                    {data.connections.find((a) => a.id === x.source)?.name} · {e.method} ·{" "}
                    {e.document} / {e.chunk} · 块内 UTF-16 [{e.start}, {e.end}){" "}
                    {e.truncated && "· 搜索截断，已回读整块"}
                  </small>
                  {x.reason && <p>理由 · {x.reason}</p>}
                  {x.status === "pending" && (
                    <>
                      <p>{c.issue}</p>
                      <div className="on-line">
                        {(["subject", "object"] as const).map((k) => (
                          <select
                            key={k}
                            aria-label={k === "subject" ? "起点实例" : "终点实例"}
                            value={d[k] ?? c[k]}
                            onChange={(event) =>
                              choose({ ...decisions, [x.id]: { ...d, [k]: event.target.value } })
                            }
                          >
                            <option value="">选择实例</option>
                            {(k === "subject" ? c.left : c.right).map((r) => (
                              <option key={r} value={r}>
                                {entity(r)}
                              </option>
                            ))}
                          </select>
                        ))}
                        <button
                          type="button"
                          className="primary"
                          disabled={c.polarity === "uncertain"}
                          onClick={() => decide([x.id], "accept")}
                        >
                          提交复核
                        </button>
                        <button
                          type="button"
                          disabled={!reason.trim()}
                          onClick={() => decide([x.id], "reject")}
                        >
                          拒绝
                        </button>
                      </div>
                    </>
                  )}
                  {x.status === "review" && (
                    <div className="on-line">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => decide([x.id], "approve")}
                      >
                        批准并合并事实
                      </button>
                      <button
                        type="button"
                        disabled={!reason.trim()}
                        onClick={() => decide([x.id], "withdraw")}
                      >
                        撤回
                      </button>
                      <small>{x.cr}</small>
                    </div>
                  )}
                </article>
              );
            })}
          </>
        )}
      </fieldset>
    </>
  );
}

function ExportPanel({ info, perform, busy }: Pick<Shared, "info" | "perform" | "busy">) {
  const [version, choose] = useState(info.model.active),
    [scope, select] = useState<string[]>([]);
  const body = info.history.find((v) => v.version === version)?.body;
  if (!body) return null;
  function download(format: string) {
    return perform(async () => {
      const file = await request<{ data: string; name: string }>("export-model", {
        id: info.model.id,
        version,
        format,
        scope: scope.length ? scope : undefined,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([file.data], { type: "text/plain;charset=utf-8" }));
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  }
  return (
    <fieldset className="on-card" disabled={busy}>
      <h3>导出定义</h3>
      <label>
        发布版本
        <select
          value={version}
          onChange={(e) => {
            choose(Number(e.target.value));
            select([]);
          }}
        >
          {info.history.map((v) => (
            <option key={v.version} value={v.version}>
              v{v.version}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary>{scope.length ? "已选 " + scope.length + " 类" : "默认导出全部对象"}</summary>
        {body.concepts.map((c) => (
          <label className="on-check" key={c.id}>
            <input
              type="checkbox"
              checked={scope.includes(c.id)}
              onChange={() => select(toggle(scope, c.id))}
            />
            {c.label}
          </label>
        ))}
      </details>
      <p>仅导出选定对象、范围内关系和指标。排除记录、物理绑定、权限和附件。</p>
      <div className="on-line">
        {["json", "yaml"].map((f) => (
          <button type="button" key={f} className="outline" onClick={() => download(f)}>
            <Download size={14} />
            导出 {f.toUpperCase()}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
const fields: Record<string, string> = {
  "*": "整项",
  aliases: "别名",
  description: "说明",
  label: "名称",
  key: "业务键",
  kind: "类型",
  min: "最少数量",
  many: "多选",
  required: "必填",
  mapping: "物理映射",
  strict: "强约束",
  base: "绑定表",
  inverse: "反向名称",
  choices: "选项",
  parent: "父级",
  from: "起点",
  to: "终点",
};
function describeValue(v: unknown, model: Proposal["model"]) {
  if (v === undefined) return "—";
  if (typeof v === "string") return v || "（空）";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (Array.isArray(v)) return v.join("、") || "（空）";
  if (!v || typeof v !== "object") return String(v);
  const node = v as Record<string, unknown>;
  const label = (id: unknown) => model.concepts.find((c) => c.id === id)?.label ?? String(id);
  if (node.from && node.to)
    return label(node.from) + " → " + label(node.to) + (node.many ? " · 多选" : " · 单选");
  if (node.kind) {
    const owner = model.concepts.find((c) => c.props.some((p) => p.id === node.id));
    const kinds: Record<string, string> = {
      number: "数值",
      checkbox: "布尔",
      text: "文本",
      date: "日期",
      select: "枚举",
    };
    return [
      owner?.label,
      kinds[String(node.kind)],
      node.key ? "业务键" : node.required ? "必填" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (node.fn) return label(node.concept) + " · " + node.fn;
  if (node.id)
    return (node.abstract ? "抽象类型" : "对象") + (node.base ? " · 已绑定" : " · 待绑定");
  return "字段映射 " + Object.keys(node).length + " 项";
}
type ModelTask={id:string;state:string;revision:number;stage:number;attempt:number;createdAt:string;error?:string;reclaimable?:boolean};
function ModelTasks({id,revision,refresh,open,perform}:{id:string;revision:number;refresh:number;open:(r:Run)=>void;perform:Shared["perform"]}){
  const [jobs,set]=useState<ModelTask[]>([]);
  const [failure,warn]=useState(false);
  const [reload,bump]=useState(0);
  useEffect(()=>{
    let disposed=false;
    let timer:ReturnType<typeof setTimeout>;
    let advancing=false;
    async function poll(){
      try{
        const tasks=await request<ModelTask[]>("ai-jobs",{id});
        if(disposed)return;
        warn(false);
        set(tasks);
        const pending=tasks.find(t=>["running","queued"].includes(t.state));
        if(!pending)return;
        if(!advancing&&(pending.state==="queued"||pending.reclaimable)){
          advancing=true;
          void request("ai-step",{id,job:pending.id}).catch(()=>{}).finally(()=>{advancing=false});
        }
        timer=setTimeout(poll,1200);
      }catch{if(!disposed)warn(true)}
    }
    void poll();
    return ()=>{disposed=true;clearTimeout(timer)};
  },[id,refresh,reload]);
  if(failure)return <div role="alert">无法读取建模任务，请核对权限或连接。<button type="button" onClick={()=>bump(v=>v+1)}>重新加载任务</button></div>;
  if(!jobs.length)return null;
  return <div className="on-card"><h3>后台建模任务</h3>
    {jobs.map(t=>{
      const active=["running","queued"].includes(t.state);
      const act=(action:string)=>perform(async()=>{
        const result=await request<Run>(action,{id,job:t.id});
        if(action==="ai-result")open(result);
        bump(i=>i+1);
      });
      return <div className="on-line" key={t.id}>
        <small>{new Date(t.createdAt).toLocaleString()} · 修订 {t.revision}</small>
        <span role="status">{t.state==="running"?(t.stage===2?"语义复核中":"生成模型中"):title(t.state)} · 已尝试 {t.attempt} 次</span>
        {(active||t.state==="failed")&&<button type="button" onClick={()=>act("ai-cancel")}>取消建模</button>}
        {t.error&&<small>{explain(t.error)}</small>}
        {t.state==="failed"&&t.revision===revision&&<button type="button" onClick={()=>act("ai-retry")}>重试建模</button>}
        {t.state==="done"&&t.revision===revision&&<button type="button" onClick={()=>act("ai-result")}>查看建模结果</button>}
        {t.revision!==revision&&<small>草稿修订已变化</small>}
      </div>;
    })}
  </div>
}
function Discovery({ info, dirty, perform, reload, busy, data,notice }: Shared) {
  const [reason,setReason]=useState("");
  const [tasks,updateTasks]=useState(0);
  const [reviewed,review]=useState<string[]>([]);
  const [ai, enableAi] = useState(false);
  const [paired, pair]=useState("");
  const [extras,include]=useState<string[]>([]);
  const [inference,selectEngine]=useState("");
  const [reuse,correct]=useState(false);
  const engine=data.inference?.find(x=>x.id===inference);
  const { id, revision, pending } = info.model;
  const [bases, setBases] = useState<string[]>([]),
    [source, choose] = useState("base"),
    [file, pick] = useState<File>(),
    [name, rename] = useState("");
  const [preview, set] = useState<Run>(),
    [selected, select] = useState<string[]>([]),
    [locks, lock] = useState<string[]>([]),
    [ignored, ignore] = useState<string[]>([]);
  const remote = data.connections.filter((x) => x.ready && !x.disabled && !x.queryOnly && ["postgres", "auto"].includes(x.kind));
  const catalogs=remote.filter(c=>c.kind==="auto");
  const libraries=data.connections.filter(c=>c.kind==="weknora"&&c.ready&&!c.disabled);
  const ready =
    source === "none" ? ai : source === "base"
      ? !!bases.length
      : source === "file"
        ? !!file
        : remote.some((x) => x.id === source);
  const open=(r:Run)=>{
    set(r);select([]);review([]);lock(r.locks);ignore(r.ignored);setReason("");
  };
  const additional=remote.some(r=>r.id===source)?extras.filter(k=>k!==source&&remote.some(x=>x.id===k)):[];
  const scan = (payload?:object,queued=false) =>
    perform(async () => {
      const input=ai?{...payload,inference:inference||undefined,receiver:engine?.receiver,extraCatalogs:additional,useCorrections:reuse}:payload;
      if(ai&&queued){
        await request("ai-queue",{id,revision,key:crypto.randomUUID(),...input,...(source==="base"?{bases}:source==="none"?{}:{source})});
        enableAi(false);pair("");choose("base");setBases([]);
        updateTasks(n=>n+1);
        notice("已提交后台任务。生成完成后请查看结果并选择采纳项。");
        return;
      }
      if (source === "file" && file && file.size > 1000000) throw Error("TOO_LARGE");
      const r =
        source === "file"
          ? await request<Run>("import-preview", { id, revision, data: await file?.text(), name })
          : await request<Run>(ai?"ai-preview":"catalog-scan", {
              id,
              revision,
              ...input,
              ...(source === "base" ? { bases } : source==="none"?{}:{ source }),
            });
      open(r);
    });
  const basis=new Map(preview?.report.ai?.basis?.map(b=>[b.id,b]));
  const required=[...new Set(preview?.changes.filter(d=>selected.includes(d.path)&&basis.get(d.id)?.conflict).map(d=>d.id))];
  const apply = () =>
    perform(async () => {
      await request("import-apply", { id, revision, run: preview?.run, selected, locks, ignored,reason,acknowledged:required.filter(x=>reviewed.includes(x)) });
      set(undefined);
      await reload("已采纳 " + selected.length + " 项至草稿。请检查数据映射与待绑定项，再提交审阅。");
    });
  const report = preview?.report;
  const available = (d: Delta) =>
    !locks.includes(d.path) &&
    !ignored.includes(d.token) &&
    d.state !== "missing" &&
    d.incoming !== undefined;
  return (
    <>
      {!preview&&!dirty&&!pending&&<ModelTasks id={id} revision={revision} refresh={tasks} open={open} perform={perform}/>}
      {dirty || pending ? (
        <div className="on-card">请先保存草稿或结束审阅，再预览建议。</div>
      ) : (
        !preview && (
          <fieldset disabled={busy} className="on-card">
            <h3>选择建模依据</h3>
            <p>可用目录 {remote.length} 个 · WeKnora 来源 {libraries.length} 个 · {data.aiModel?"本机 Ollama "+data.aiModel:"未启用本机模型"}</p>
            {!ai&&catalogs.length===1&&libraries.length===1&&data.aiModel&&
              <div className="wk-engine">
                <strong>协同建模</strong>
                <p>结构目录 · {catalogs[0].name}　文档来源 · {libraries[0].name}</p>
                <button type="button" className="primary" onClick={()=>{
                  enableAi(true);choose(catalogs[0].id);pair(libraries[0].id);setBases([]);
                }}>选用目录并浏览 WeKnora</button>
              </div>}
            <label className="on-check">
              <input type="checkbox" checked={ai} onChange={e=>{pair("");enableAi(e.target.checked);choose(e.target.checked?"none":"base");setBases([])}}/>
              AI 自动建模
            </label>
            <p>预览只比较来源与当前草稿。可以逐字段选择，缺失项保留本地定义。</p>
            <label>
              扫描或导入
              <select value={source} onChange={(e) => choose(e.target.value)}>
                {ai && <option value="none">从需求和文档开始</option>}
                <option value="base">工作区 Base 画像</option>
                {!ai && <option value="file">本地 JSON / YAML 文件</option>}
                {remote.map((x) => (
                  <option value={x.id} key={x.id}>
                      {kinds[x.kind]} · {x.name}{x.databaseName ? " · " + x.databaseName : ""}
                  </option>
                ))}
              </select>
            </label>
            {source === "base" && (
              <div className="oi-bases">
                {!info.sources.length && <p>当前没有可用表，可先导入文件或在数据映射页建表。</p>}
                {info.sources.map((b) => (
                  <label className="on-check" key={b.id}>
                    <input
                      type="checkbox"
                      checked={bases.includes(b.id)}
                      onChange={() => setBases(toggle(bases, b.id))}
                    />
                    {b.name} <small>{b.slug}</small>
                  </label>
                ))}
              </div>
            )}
            {source==="base" && info.sources.filter(b=>bases.includes(b.id)).map(b=>
              <BaseSample key={b.id} base={b.id} id={id} name={b.name} perform={perform}/>)}
            {source === "file" && (
              <>
                <label>
                  模型文件（最多 1 MB）
                  <input
                    type="file"
                    accept=".yaml,.yml,.json"
                    onChange={(e) => pick(e.target.files?.[0])}
                  />
                </label>
                <label>
                  来源标识（可选，同一来源重跑请保持一致）
                  <input value={name} maxLength={100} onChange={(e) => rename(e.target.value)} />
                </label>
                <p>支持 new-ontology/v1 与 Auto-Ontology 原生 YAML。Ossie 仅做识别与损失报告。</p>
              </>
            )}
            {ai&&<>
              {remote.some(x=>x.id===source)&&remote.filter(r=>r.id!==source).map(r=><label className="on-check" key={r.id}>
                <input type="checkbox" checked={additional.includes(r.id)} disabled={!additional.includes(r.id)&&additional.length>=2} onChange={()=>include(toggle(additional,r.id))}/>附加目录 · {r.name}
              </label>)}
              {!!data.inference?.length&&<label>建模引擎<select value={inference} onChange={e=>selectEngine(e.target.value)}>
                <option value="">默认本机模型</option>
                {data.inference.map(x=><option value={x.id} key={x.id}>{x.provider} · {x.host} · {x.model}</option>)}
              </select></label>}
              <label className="on-check"><input type="checkbox" checked={reuse} onChange={e=>correct(e.target.checked)}/>沿用同一组来源上次采纳后人工修改的别名和说明</label>
            </>}
            {ai ? <AiOptions scope={JSON.stringify([id,source,bases,data.aiModel,additional,inference,engine,reuse])} id={id} model={inference?engine?.model??null:data.aiModel} engine={engine?engine.provider+" · "+engine.host:undefined} connections={data.connections}
              initialSource={paired} revision={revision} reload={reload}
              explain={explain} catalogKind={source==="base"?"base":remote.find(c=>c.id===source)?.kind}
              perform={perform} ready={ready} generate={scan}/> : <button className="primary" type="button" disabled={!ready} onClick={()=>scan()}>
              <SearchCheck size={15} />
              {source === "file" ? "预览文件" : "扫描并比较"}
            </button>}
          </fieldset>
        )
      )}
      {preview && report && (
        <fieldset disabled={busy} className="on-card">
          <div className="on-line">
            <h3>{report.format === "catalog" ? "目录画像" : report.format}</h3>
            <span className="on-badge">
              {report.model.concepts.length} 类 · {report.model.relations.length} 条关系
            </span>
            <div className="on-spacer" />
            <button
              type="button"
              onClick={() =>
                perform(async () => {
                  await request("import-cancel", { id, run: preview.run });
                  set(undefined);
                })
              }
            >
              取消预览
            </button>
          </div>
          <small>SHA-256 · {preview.hash}</small>
          {report.ai && <Provenance id={id} ai={report.ai}/>}
          {report.loss.length > 0 && (
            <details open>
              <summary>损失与待确认项 · {report.loss.length}</summary>
              {report.loss.map((x, i) => (
                <p key={x + String(i)}>{x}</p>
              ))}
            </details>
          )}
          {report.profiles.map((p) => (
            <details key={p.table} open>
              <summary>
                {p.table} · 候选键 {p.identity.join(" + ") || "未确定"}
                {p.bridge && " · 保留明细粒度"}
              </summary>
              <div className="oi-table">
                <table>
                  <thead>
                    <tr>
                      {["字段", "类型", "行数", "空值", "不同值", "重复", "范围"].map((n) => (
                        <th key={n}>{n}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.fields.map((f) => (
                      <tr key={f.name}>
                        <td>{f.name}</td>
                        <td>{f.format}</td>
                        {f.sensitive ? (
                          <td colSpan={5}>敏感列未读取</td>
                        ) : (
                          <>
                            <td>{f.total}</td>
                            <td>{f.nulls}</td>
                            <td>{f.distinct}</td>
                            <td>{f.duplicates}</td>
                            <td>{f.range ?? "—"}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
          {report.links.map((l) => (
            <p key={l.id}>
              {l.from} → {l.to} · {l.via} · {l.keys} · 匹配 {l.matched}/{l.nonNull}（
              {Math.round(l.coverage * 100)}%） · 总行 {l.total} · 孤儿 {l.orphans} · 目标重键{" "}
              {l.duplicateTargets} · {l.verified ? "待确认" : "需核实"}
            </p>
          ))}
          {!report.blocked && (
            <>
              <h3>三方比较 · {preview.changes.length} 项</h3>
              {report.ai&&report.model.concepts.filter(c=>c.props.filter(p=>p.key).length>1).map(c=>
                <p key={c.id}>{c.label} · 复合业务键需完整采纳 · {c.props.filter(p=>p.key).map(p=>p.label).join(" + ")}</p>)}
              {!preview.changes.length ? (
                <p>没有新增或修改，草稿保持不变。</p>
              ) : (
                <>
                  <div className="on-line">
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        select(
                          preview.changes
                            .filter((d) => d.state === "add" && available(d))
                            .map((d) => d.path),
                        )
                      }
                    >
                      仅选全部新增
                    </button>
                    <button type="button" onClick={() => select([])}>
                      清空选择
                    </button>
                    <small>锁定保护字段，忽略仅跳过本次内容。</small>
                  </div>
                  <div className="oi-table oi-compare">
                    <table>
                      <thead>
                        <tr>
                          {["采纳", "建议", "上次采纳", "当前草稿", "来源", "保护"].map((s) => (
                            <th key={s}>{s}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.changes.map((d) => (
                          <tr key={d.path}>
                            <td>
                              <input
                                aria-label={"采纳 " + d.label + " " + d.field}
                                type="checkbox"
                                disabled={!available(d)}
                                checked={selected.includes(d.path)}
                                onChange={() => select(toggle(selected, d.path))}
                              />
                            </td>
                            <td>
                              <strong>{d.label}</strong> · {fields[d.field] ?? d.field}
                              <br />
                              <small>{title(d.state)}</small>
                              {report.ai && basis.has(d.id) && <>
                                {basis.get(d.id)?.conflict && <p className="oi-alert">{basis.get(d.id)?.conflict}</p>}
                                <BasisDetails id={id} ai={report.ai} basis={basis.get(d.id)!}/>
                              </>}
                            </td>
                            {[d.before, d.now, d.incoming].map((v, i) => {
                              const value = describeValue(
                                v,
                                i === 1 ? info.model.draft : report.model,
                              );
                              return (
                                <td key={["base", "current", "next"][i]}>
                                  {v && typeof v === "object" ? (
                                    <details>
                                      <summary>{value}</summary>
                                      <code>{JSON.stringify(v, null, 2)}</code>
                                    </details>
                                  ) : (
                                    value
                                  )}
                                </td>
                              );
                            })}
                            <td>
                              <label className="on-check">
                                <input
                                  type="checkbox"
                                  checked={locks.includes(d.path)}
                                  onChange={() => {
                                    select(selected.filter((x) => x !== d.path));
                                    lock(toggle(locks, d.path));
                                  }}
                                />
                                锁定
                              </label>
                              <label className="on-check">
                                <input
                                  type="checkbox"
                                  checked={ignored.includes(d.token)}
                                  onChange={() => {
                                    select(selected.filter((x) => x !== d.path));
                                    ignore(toggle(ignored, d.token));
                                  }}
                                />
                                忽略
                              </label>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {report.ai&&<label>采纳说明（可选）<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>}
                  {required.map(k=><label className="on-check" key={k}>
                    <input type="checkbox" checked={reviewed.includes(k)} onChange={()=>review(toggle(reviewed,k))}/>
                    已复核文档冲突，保留建议 · {basis.get(k)?.label}
                  </label>)}
                  <button
                    type="button"
                    disabled={
                      dirty || required.some(k=>!reviewed.includes(k)) ||
                      !!pending ||
                      (!selected.length &&
                        JSON.stringify(locks) === JSON.stringify(preview.locks) &&
                        JSON.stringify(ignored) === JSON.stringify(preview.ignored))
                    }
                    className="primary"
                    onClick={apply}
                  >
                    应用至草稿（{selected.length}）
                  </button>
                </>
              )}
            </>
          )}
        </fieldset>
      )}
    </>
  );
}
