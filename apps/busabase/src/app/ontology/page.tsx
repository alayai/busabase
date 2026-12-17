"use client";
import {
  changes,
  type Issue,
  type Model,
  type Row,
  type Source,
  semantics,
} from "busabase-core/ontology/model";
import {
  Archive,
  ArrowRight,
  BookOpenCheck,
  Boxes,
  ChartNoAxesCombined,
  Check,
  ChevronLeft,
  Database,
  Files,
  FileUp,
  GitPullRequest,
  Layers,
  LayoutGrid,
  Network,
  Plus,
  Redo2,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  SquareStack,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { type Info, request, type Summary } from "./client";
import { Designer, Mappings } from "./designer";
import { Explorer } from "./explorer";
import { Instances } from "./instances";
import { Integrations } from "./integrations";
import { AiHistory } from "./ai";
import {WorkflowGuide} from "./workflow-guide";
import { Questions } from "./questions";
import { type Account, TeamBar, TeamGate } from "./team";
import { link, template } from "./templates";
import "./workspace.css";

const tabs = [
  "模型设计",
  "数据映射",
  "审阅与版本",
  "实例探索",
  "附件",
  "文档与证据",
  "建模建议",
  "指标与问答",
  "关系图谱",
  "业务应用",
];
const icons = [
  Network,
  Database,
  GitPullRequest,
  Boxes,
  Files,
  BookOpenCheck,
  ScanSearch,
  ChartNoAxesCombined,
  Network,
  LayoutGrid,
];
const blank: Model = { concepts: [], relations: [] };
function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export default function Page() {
  return (
    <TeamGate>
      {(account) => (
        <Workspace
          key={account ? [account.space, account.subject, account.revision].join("/") : "local"}
          account={account}
        />
      )}
    </TeamGate>
  );
}
function Workspace({ account }: { account?: Account }) {
  const permitted = (role: string) => !account || account.roles.includes(role);
  const editor = permitted("modeler"),
    reviewer = permitted("reviewer");
  const [list, setList] = useState<Summary[]>([]),
    [sources, setSources] = useState<Source[]>([]);
  const [info, setInfo] = useState<Info>(),
    [name, setName] = useState(""),
    [start, setStart] = useState("采购管理"),
    [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState(""),
    [archived, setArchived] = useState(false);
  const [m, setM] = useState<Model>(blank),
    [tab, setTab] = useState(0),
    [selected, pick] = useState("");
  const [past, setPast] = useState<Model[]>([]),
    [future, setFuture] = useState<Model[]>([]);
  const [msg, setMsg] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [message, reason] = useState(""),
    [issues, setIssues] = useState<Issue[]>([]),
    [compare, setCompare] = useState(0);
  const [jump,setJump]=useState<{concept:string;row?:Row}>();
  function navigate(step:number,concept="",row?:Row){
    if(!canVisit(step))return;
    setJump(concept?{concept,row}:undefined);
    setTab(step);
  }
  const [preview, setPreview] = useState<Row[]>([]);
  const [previewCounts,setPreviewCounts]=useState<Record<string,number>>({});
  const [conflict, setConflict] = useState<Info>();
  const [loading, setLoading] = useState(true);
  const canExport = permitted("export");
  const exportDraft = (filename: string) => {
    if (!info || !canExport) return;
    void execute(async () => {
      const {data} = await request<{data:string}>("export-draft", {id:info.model.id,draft:m});
      download(filename,new Blob([data],{type:"application/json"}));
    });
  };
  const model = info?.model,
    locked = !!model?.pending,
    dirty = m !== model?.draft;
  const draftKey = model && !account ? "ontology.edit." + model.id + "." + model.revision : "";
  const current = info?.history[0],
    baseline = info?.history.find((v) => v.version === compare) ?? current;
  const [rightVersion, setRightVersion] = useState(0);
  const diff = changes(
    baseline?.body ?? blank,
    info?.history.find((v) => v.version === rightVersion)?.body ?? m,
  );
  const mutex = useRef(false);
  async function execute(cb: () => Promise<void>, ok = "") {
    if (mutex.current) return false;
    mutex.current = true;
    setBusy(true);
    setMsg("");
    setError("");
    try {
      await cb();
      setMsg(ok);
      return true;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setError(why);
      if (model && /草稿已更新|草稿已修改|版本冲突/.test(why))
        setConflict(await request<Info>("get", { id: model.id,compact:true }).catch(() => undefined));
      return false;
    } finally {
      mutex.current = false;
      setLoading(false);
      setBusy(false);
    }
  }
  async function reload(id?: string, reset = false) {
    setConflict(undefined);
    setPreview([]);
    if (!id) {
      const data = await request<{ models: Summary[]; sources: Source[] }>("list");
      setList(data.models);
      setSources(data.sources);
      setInfo(undefined);
      setTab(0);
      setIssues([]);
      return;
    }
    const data = await request<Info>("get", { id,compact:true });
    setInfo(data);
    setM(data.model.draft);
    setIssues([]);
    setPast([]);
    setFuture([]);
    setCompare(0);
    setRightVersion(0);
    if (reset) {
      setJump(undefined);
      pick(data.model.draft.concepts[0]?.id ?? "");
      setTab(0);
      reason("");
      const cached =
        !account && sessionStorage.getItem("ontology.edit." + id + "." + data.model.revision);
      if (cached && !data.model.pending) setM(JSON.parse(cached));
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only bootstrap once. Subsequent navigation loads drafts explicitly.
  useEffect(() => {
    document.title = "业务本体 · New Ontology";
    execute(async () => {
      await reload();
      const url = new URL(location.href);
      if (url.searchParams.has("open") || url.searchParams.has("node")) {
        const data = await request<{ models: Summary[] }>("list");
        const found = data.models.find(
          (x) =>
            (x.slug === url.searchParams.get("open") || x.id === url.searchParams.get("node")) &&
            !x.archived,
        );
        if (found) {
          await reload(found.id, true);
          const step=url.searchParams.get("step");
          if(step!==null&&/^[0-9]$/.test(step)&&canVisit(Number(step)))setTab(Number(step));
          else if(url.searchParams.has("discovery")&&editor)setTab(6);
          else if(url.searchParams.has("questions")&&(editor||reviewer||permitted("reader")||permitted("record")))setTab(7);
          else if (url.searchParams.has("node"))
            setTab(url.searchParams.has("evidence")&&canVisit(5)?5:canVisit(2)?2:canVisit(7)?7:0);
        }
      }
    });
  }, []);
  function canVisit(i:number){
    if([1,2].includes(i))return editor||reviewer;
    if(i===6)return editor||permitted("source")||permitted("export");
    if(i===5)return editor||reviewer||permitted("source");
    if([7,8,9].includes(i))return editor||reviewer||permitted("reader")||permitted("record");
    return true;
  }
  useEffect(()=>{
    if(!model||loading)return;
    const url=new URL(location.href);
    if(!url.searchParams.has("open")&&!url.searchParams.has("node"))return;
    for(const key of ["discovery","questions","evidence"])url.searchParams.delete(key);
    if(tab===6)url.searchParams.set("discovery","1");
    if(tab===7)url.searchParams.set("questions","1");
    url.searchParams.set("step",String(tab));
    history.replaceState(null,"",url);
  },[model?.id,tab,loading]);
  useEffect(() => {
    if (model && !locked && draftKey) {
      if (dirty) sessionStorage.setItem(draftKey, JSON.stringify(m));
      else sessionStorage.removeItem(draftKey);
    }
  }, [m, draftKey, dirty, locked, model]);
  function open(id?: string,step=0) {
    if (model && dirty && !confirm("草稿仅保存在此标签页，仍要离开？")) return;
    execute(async () => {
      await reload(id, true);
      const slug = list.find((x) => x.id === id)?.slug;
      history.replaceState(null, "", slug ? "/ontology?open=" + slug : "/ontology");
      if(id&&canVisit(step))setTab(step);
    });
  }
  function change(next: Model) {
    if (locked || busy || !editor) return;
    setPast([...past.slice(-39), m]);
    setFuture([]);
    setM(next);
    setMsg("");
    setIssues([]);
    setPreview([]);
  }
  const connect = (from: string, to: string) => {
    const r = link(from, to, "关系 " + (m.relations.length + 1));
    change({ ...m, relations: [...m.relations, r] });
    pick(r.id);
  };
  async function run(action: string, params: object = {}, ok = "操作已完成") {
    if (!model) return false;
    return execute(async () => {
      let revision = model.revision;
      if (dirty) {
        const saved = await request<Info["model"]>("save", { id: model.id, revision, draft: m });
        revision = saved.revision;
        sessionStorage.removeItem(draftKey);
        setInfo({ ...info!, model: saved });
        setM(saved.draft);
      }
      if (action !== "save") {
        const result = await request<{ materialized?: boolean; id?: string }>(action, {
          id: model.id,
          revision,
          ...params,
        });
        if (result.materialized === false) throw Error("记录变更等待工作区审阅 · " + result.id);
      }
      await reload(action === "archive" ? undefined : model.id);
      if (action === "archive") history.replaceState(null, "", "/ontology");
      if (action === "submit" || action === "publish") setTab(2);
      if (action === "restore") setTab(0);
      reason("");
    }, ok);
  }
  async function saveRecord(action:string,params:object){
    if(!info||!model||!permitted("record"))return false;
    return execute(async()=>{
      const result=await request<{materialized?:boolean;id?:string}>(action,{...params,id:model.id,revision:model.revision});
      if(result.materialized===false)throw Error("记录变更等待工作区审阅 · "+result.id);
      const next=await request<Info>("get",{id:model.id,compact:true});
      if(dirty){
        if(next.model.revision!==model.revision||next.model.active!==model.active){
          setConflict(next);
          throw Error("记录已保存，模型已变化，请核对草稿并刷新");
        }
        setInfo({...info,live:next.live});
      }else{
        setInfo(next);setM(next.model.draft);
      }
      setJump(undefined);
    },action==="delete"?"记录已归档":"记录已保存");
  }
  function check() {
    execute(async () => {
      const data = await request<{ issues: Issue[]; rows: Row[]; check:{counts:Record<string,number>}; issueCount?:number }>("check", {
        id: model!.id,
        draft: m,
        compact:true,
      });
      setIssues(data.issues);
      setPreview(data.rows);
      setPreviewCounts(data.check.counts);
      if (data.issues.length)
        throw Error("发现 " + (data.issueCount??data.issues.length) + " 个问题，点击下方条目定位"+(data.issueCount && data.issueCount>100?"（展示前 100 项）":""));
    }, "模型与数据校验通过");
  }
  const active = list.filter((s) => !s.archived),
    shown = list.filter((x) => !!x.archived === archived && x.name.includes(search));
  const newModel = (source: string) =>
    execute(async () => {
      if (!name.trim()) throw Error("请填写本体名称");
      const draft = template(
        source,
        sources.filter((b) => chosen.includes(b.id)),
      );
      if (source === "已有表" && !draft.concepts.length) throw Error("请勾选要导入的表");
      const item = await request<{ id: string; namespace: string }>("create", { name, draft });
      await reload(item.id, true);
      setName("");
      setChosen([]);
      history.replaceState(null, "", "/ontology?open=" + item.namespace);
    }, "草稿已创建");
  return (
    <main className="on-app" data-team={!!account}>
      <header className="on-top">
        <button type="button" className="on-brand" onClick={() => open()}>
          <Network size={23} />
          New Ontology
        </button>
        {info ? (
          <>
            <button type="button" onClick={() => open()}>
              <ChevronLeft size={15} />
              本体库
            </button>
            <strong>{info.name}</strong>
            <span className="on-badge">
              {locked
                ? "待审阅"
                : dirty
                  ? "未保存"
                  : current
                    ? "v" + current.version + " 已发布"
                    : "草稿"}
            </span>
          </>
        ) : (
          <span className="on-badge">{account?.space ?? "本地工作区"}</span>
        )}
        <div className="on-spacer" />
        {permitted("source") && (
          <Link
            href={
              model
                ? "/ontology/integrations?node=" + encodeURIComponent(model.id)
                : "/ontology/integrations"
            }
          >
            第三方集成
          </Link>
        )}
        {account ? (
          <TeamBar account={account} />
        ) : (
          <a href="/dashboard/local/home" target="_blank" rel="noreferrer">
            <LayoutGrid size={16} />
            Busabase 工作区 ↗
          </a>
        )}
        <button
          type="button"
          title="刷新"
          aria-label="刷新"
          disabled={busy}
          onClick={() => {
            if (!model || !dirty || confirm("加载服务器版本并放弃本页修改？")) {
              sessionStorage.removeItem(draftKey);
              execute(() => reload(model?.id));
            }
          }}
        >
          <RefreshCw size={16} />
        </button>
      </header>
      {info && model && (
        <div className="on-nav">
          <nav>
            {tabs.map((t, i) => {
              if(!canVisit(i))return null;
              const Icon = icons[i];
              return (
                <button
                  type="button"
                  key={t}
                  className={tab === i ? "active" : ""}
                  onClick={() => navigate(i)}
                >
                  <Icon size={16} />
                  {t}
                </button>
              );
            })}
          </nav>
          <div className="on-spacer" />
          {editor && (tab < 3 || tab === 4 || tab === 7) && (
            <>
              <button
                type="button"
                disabled={!past.length || locked || busy}
                title="撤销"
                onClick={() => {
                  setPreview([]);
                  setIssues([]);
                  setM(past.at(-1)!);
                  setPast(past.slice(0, -1));
                  setFuture([...future, m]);
                }}
              >
                <Undo2 size={15} />
              </button>
              <button
                type="button"
                disabled={!future.length || locked || busy}
                title="重做"
                onClick={() => {
                  setPreview([]);
                  setIssues([]);
                  setM(future.at(-1)!);
                  setFuture(future.slice(0, -1));
                  setPast([...past, m]);
                }}
              >
                <Redo2 size={15} />
              </button>
              <button type="button" disabled={busy} onClick={check}>
                <ShieldCheck size={16} />
                校验
              </button>
              <button
                type="button"
                className="outline"
                disabled={busy || locked || !dirty}
                onClick={() => run("save", {}, "已保存到 PostgreSQL")}
              >
                保存草稿
              </button>
              {tab !== 2 && (
                <button type="button" className="primary" onClick={() => setTab(2)}>
                  {locked ? "查看审阅" : "准备发布"}
                  <ArrowRight size={15} />
                </button>
              )}
            </>
          )}
        </div>
      )}
      {info&&model&&(editor||reviewer)&&<WorkflowGuide key={model.id} draft={m} published={model.active}
        changed={info.draftDigest!==info.activeDigest} pending={locked} dirty={dirty} tab={tab} select={setTab}
        editor={editor} reviewer={reviewer} team={!!account} issues={issues.length}/>}
      {(error || msg || busy) && (
        <div role="status" className={error ? "on-alert" : "on-toast"}>
          {busy ? "正在处理…" : error || msg}
          <button
            type="button"
            onClick={() => {
              setMsg("");
              setError("");
              setIssues([]);
            }}
          >
            ×
          </button>
        </div>
      )}
      {conflict && (
        <div className="on-card">
          <h3>草稿冲突 · 服务器 r{conflict.model.revision}</h3>
          <p>另一窗口保存了更新。以下是当前输入相对于服务器的差异。</p>
          {changes(conflict.model.draft, m).map((x) => (
            <details key={x.id}>
              <summary>{x.label}</summary>
              <pre>{JSON.stringify({ 服务器: x.prev, 本页: x.next }, null, 2)}</pre>
            </details>
          ))}
          <div className="on-line">
            {canExport && <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => exportDraft("本地修改.json")}
            >
              下载本页修改
            </button>}
            <button type="button" onClick={() => execute(() => reload(conflict.model.id))}>
              载入服务器草稿
            </button>
            {!conflict.model.pending && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("保留本页的全部修改，使用最新修订号？请比较差异后再手动保存。")) {
                    setInfo(conflict);
                    setConflict(undefined);
                    setError("");
                  }
                }}
              >
                保留本页版本继续编辑
              </button>
            )}
          </div>
        </div>
      )}
      {issues.length > 0 && (
        <div className="on-issues">
          {issues.map((x) => (
            <button
              type="button"
              key={x.at + x.code + x.message}
              onClick={() => {
                if (x.at === "attachments") {
                  setTab(4);
                  return;
                }
                pick(m.concepts.find((c) => c.props.some((p) => p.id === x.at))?.id || x.at);
                setTab(0);
              }}
            >
              {x.message}
            </button>
          ))}
        </div>
      )}
      {loading ? (
        <div className="on-empty">正在打开工作区…</div>
      ) : !info || !model ? (
        <section className="on-home">
          <div className="on-hero">
            <div>
              <div className="on-kicker">工作区　 /　 业务本体</div>
              <h1>本体库</h1>
              <p>定义业务对象，连接数据表，沿着关系查找记录。</p>
              {permitted("source") && (
                <Link className="outline" href="/ontology/integrations">
                  连接 Auto-Ontology 和 WeKnora <ArrowRight size={15} />
                </Link>
              )}
            </div>
            <div className="on-stats">
              {[
                [active.length, "本体"],
                [active.filter((x) => x.active).length, "已发布"],
                [sources.length, "可用表"],
              ].map(([n, t]) => (
                <div key={t}>
                  <strong>{n}</strong>
                  {t}
                </div>
              ))}
            </div>
          </div>
          <div className="on-home-grid">
            <div>
              <div className="on-heading">
                <h2>{archived ? "已归档" : "我的本体"}</h2>
                <input
                  placeholder="搜索本体"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button type="button" onClick={() => setArchived(!archived)}>
                  <Archive size={15} />
                  {archived ? "返回" : "归档"}
                </button>
              </div>
              {!shown.length && (
                <div className="on-card on-empty">
                  <SquareStack size={38} />
                  <h3>{!active.length && !archived ? "创建第一个业务本体" : "没有匹配的本体"}</h3>
                  <p>支持从空白、模板或现有 Base 开始。</p>
                </div>
              )}
              {shown.map((x) => (
                <div className="on-card on-list" key={x.id}>
                  <div className="on-icon">
                    <Layers size={21} />
                  </div>
                  <div>
                    <h3>{x.name}</h3>
                    <small>
                      {x.pending ? "等待审阅" : x.active ? "已发布 · v" + x.active : "草稿"}　
                      {x.slug}
                    </small>
                  </div>
                  <div className="on-spacer" />
                  {!archived&&(editor||reviewer||x.active>0&&canVisit(7))&&
                    <button type="button" onClick={()=>open(x.id,x.pending&&(editor||reviewer)?2:x.active&&canVisit(7)?7:editor?6:2)}>
                      {x.pending&&(editor||reviewer)?"查看审阅":x.active?"进入问答":editor?"开始建模":"查看草稿"}
                    </button>}
                  {archived ? (
                    <button
                      type="button"
                      onClick={() =>
                        execute(async () => {
                          await request("unarchive", { id: x.id, revision: x.revision });
                          await reload();
                          setArchived(false);
                        })
                      }
                    >
                      恢复本体
                    </button>
                  ) : (
                    <button type="button" className="outline" onClick={() => open(x.id)}>
                      打开
                      <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div hidden={!editor} className="on-card on-start">
              <h2>新建本体</h2>
              <label>
                本体名称
                <input
                  placeholder="例如，供应链管理"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <strong>选择起点</strong>
              {["空白", "采购管理", "设备维保", "已有表"].map((t, i) => (
                <button
                  type="button"
                  key={t}
                  className={start === t ? "choose current" : "choose"}
                  onClick={() => setStart(t)}
                >
                  <div>
                    {t}
                    <small>
                      {
                        [
                          "自己定义所有类型与关系",
                          "供应商、订单、订单行与物料",
                          "设备、工单与技术员",
                          "从现有 Base 读取字段与关联",
                        ][i]
                      }
                    </small>
                  </div>
                  {t === start && <Check size={17} />}
                </button>
              ))}
              {start === "已有表" && (
                <div className="on-scroll">
                  {sources.map((s) => (
                    <label className="on-check" key={s.id}>
                      <input
                        type="checkbox"
                        checked={chosen.includes(s.id)}
                        onChange={(e) =>
                          setChosen(
                            e.target.checked ? [...chosen, s.id] : chosen.filter((t) => t !== s.id),
                          )
                        }
                      />
                      {s.name} · {s.slug}
                    </label>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="primary"
                disabled={busy || !name.trim()}
                onClick={() => newModel(start)}
              >
                <Plus size={16} />
                创建本体
              </button>
            </div>
          </div>
        </section>
      ) : (
        <>
          {tab === 0 && (
            <Designer
              m={m}
              scope={account ? account.subject + "." + model.id : model.id}
              selected={selected}
              pick={pick}
              change={change}
              locked={locked || busy || !editor}
              connect={connect}
            />
          )}
          {tab === 1 && (
            <Mappings
              m={m}
              preview={preview}
              counts={previewCounts}
              sources={info.sources}
              change={change}
              locked={locked || busy || !editor}
              check={check}
              provision={() => {
                if (
                  confirm(
                    "按当前预览创建未绑定的表及缺失的关系字段？已生成的表会保留，现有手动映射表不会改动。",
                  )
                )
                  run("provision", {}, "已回读 Base 表和字段标识，请检查映射");
              }}
            />
          )}
          {tab === 2 && (
            <section className="on-content">
              <div className="on-heading">
                <div>
                  <h2>审阅与版本</h2>
                  <p>
                    {locked ? "内容已冻结 · " + info.pending?.id : "草稿修订 " + model.revision}　
                    {model.restoredFrom ? "基于历史版本 v" + model.restoredFrom : ""}
                  </p>
                </div>
                {canExport && (editor || reviewer) && <button
                  type="button"
                  disabled={busy}
                  onClick={() => exportDraft(info.name + ".json")}
                >
                  导出草稿
                </button>}
                <button
                  type="button"
                  disabled={locked || busy}
                  onClick={() => {
                    if (confirm("归档本体？原有数据表会保留。")) run("archive");
                  }}
                >
                  <Archive size={15} />
                  归档
                </button>
              </div>
              <div className="on-split">
                <div className="on-card">
                  <p className="on-hint">
                    {current && semantics(m) === semantics(current.body)
                      ? "定义与已审版本一致"
                      : "此草稿尚未认证 · 需通过校验与人工审阅"}
                  </p>
                  <AiHistory key={model.id+"-"+model.revision} id={model.id}/>
                  <div className="on-heading">
                    <h3>变更对比 · {diff.length} 项</h3>
                    <select
                      aria-label="对比基线"
                      value={compare}
                      onChange={(e) => setCompare(+e.target.value)}
                    >
                      <option value={0}>当前发布版</option>
                      {info.history.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}
                        </option>
                      ))}
                    </select>
                    <span>→</span>
                    <select
                      aria-label="对比目标"
                      value={rightVersion}
                      onChange={(e) => setRightVersion(+e.target.value)}
                    >
                      <option value={0}>当前草稿</option>
                      {info.history.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}
                        </option>
                      ))}
                    </select>
                  </div>
                  {diff.map((x) => (
                    <details className="on-diff" key={x.id}>
                      <summary>
                        <span className="on-badge">{x.impact}</span>　
                        {!x.prev ? "新增" : !x.next ? "移除" : "修改"} · {x.label}
                      </summary>
                      <div className="on-line">
                        {x.next && (
                          <button
                            type="button"
                            className="outline"
                            onClick={() => {
                              if (x.id.startsWith("file/")) {
                                setTab(4);
                                return;
                              }
                              pick(x.next && "owner" in x.next ? x.next.owner : x.id);
                              setTab(0);
                            }}
                          >
                            定位定义
                          </button>
                        )}
                        <button type="button" onClick={() => setTab(1)}>
                          检查绑定
                        </button>
                      </div>
                      {x.affected.length > 0 && <p>影响范围 · {x.affected.join("、")}</p>}
                      {m.measures
                        ?.filter((def) => def.field === x.id || def.concept === x.id)
                        .map((def) => (
                          <button
                            type="button"
                            key={def.id}
                            className="outline"
                            onClick={() => {
                              pick(def.id);
                              setTab(0);
                            }}
                          >
                            定位指标 · {def.label}
                          </button>
                        ))}
                      {m.relations
                        .filter((rel) => rel.from === x.owner || rel.to === x.owner)
                        .map((rel) => (
                          <button
                            type="button"
                            key={rel.id}
                            onClick={() => {
                              pick(rel.id);
                              setTab(0);
                            }}
                          >
                            定位关系 · {rel.label}
                          </button>
                        ))}
                      <pre>{JSON.stringify({ 变更前: x.prev, 变更后: x.next }, null, 2)}</pre>
                    </details>
                  ))}
                  {!diff.length && <p>没有定义差异</p>}
                  <div className="on-spacer" />
                  {locked ? (
                    <>
                      <p>{info.pending?.message}</p>
                      <a
                        target="_blank"
                        rel="noreferrer"
                        href={"/dashboard/local/inbox/" + model.pending}
                      >
                        在 Busabase Inbox 中审阅 ↗
                      </a>
                      <div className="on-line">
                        <button
                          type="button"
                          className="primary"
                          disabled={busy || !!compare || !!rightVersion || !reviewer}
                          onClick={() => {
                            if (
                              confirm(
                                account
                                  ? "确认独立复核并发布？"
                                  : "以本地管理员身份确认审阅并发布？",
                              )
                            )
                              run("publish", { cr: model.pending }, "版本已发布");
                          }}
                        >
                          确认并发布
                        </button>
                        <button
                          type="button"
                            disabled={!reviewer||busy}
                          onClick={() => {
                            const text = prompt("退回原因");
                            if (text) run("reject", { cr: model.pending, message: text });
                          }}
                        >
                          退回
                        </button>
                        <button
                          type="button"
                            disabled={!editor||busy}
                          onClick={() => run("withdraw", { cr: model.pending })}
                        >
                          撤回
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <label>
                        变更说明
                        <input
                          value={message}
                          onChange={(e) => reason(e.target.value)}
                          placeholder="本次发布的原因与影响"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !editor || (!diff.length && !model.restoredFrom) ||
                          !!compare ||
                          !!rightVersion
                        }
                        className="primary"
                        onClick={() => {
                          const breaking = diff.filter((x) => x.impact === "破坏");
                          if (
                            breaking.length &&
                            !confirm(
                              "存在 " +
                                breaking.length +
                                " 项破坏性变更，请先核实映射、数据迁移与恢复方案。确认已处理并提交？",
                            )
                          )
                            return;
                          run(
                            "submit",
                            { message, confirmBreaking: !!breaking.length },
                            "提交成功，等待明确审阅",
                          );
                        }}
                      >
                        提交审阅
                      </button>
                    </>
                  )}
                  <p className="on-hint">
                    {account ? "团队模式需另一名成员复核。" : "本地模式允许本人复核。"}
                    恢复只创建新草稿，保留原表和业务记录。
                  </p>
                </div>
                <div className="on-card">
                  <h3>发布记录</h3>
                  {!current && <p>首次发布后将在此显示记录。</p>}
                  {info.history.map((v) => (
                    <div key={v.version} className="on-version">
                      <strong>
                        v{v.version}　{v.message}
                      </strong>
                      <small>
                        {new Date(v.createdAt).toLocaleString()} · {v.reviewer}
                      </small>
                      <small title={v.digest}>
                        发布摘要 · {v.digest.slice(0, 10)}
                        {v.restoredFrom ? " · 恢复自 v" + v.restoredFrom : ""}
                      </small>
                      {v.body.attachments?.map((a) => (
                        <button type="button" key={a.id} onClick={() => setTab(4)} title={a.sha}>
                          <Files size={14} />
                          {a.name} · {a.sha.slice(0, 8)}
                        </button>
                      ))}
                      <a href={"/dashboard/local/inbox/" + v.cr} rel="noreferrer" target="_blank">
                        审阅记录 ↗
                      </a>
                      <AiHistory key={model.id+"-"+v.version} id={model.id} version={v.version}/>
                      <button
                        type="button"
                        disabled={locked || busy || !reviewer}
                        onClick={() => {
                          if (confirm("用 v" + v.version + " 覆盖当前草稿？"))
                            run("restore", { version: v.version });
                        }}
                      >
                        恢复为草稿
                      </button>
                    </div>
                  ))}
                  {info.decisions
                    .filter((d) => d.reason)
                    .map((d) => (
                      <p key={d.cr}>
                        {d.status === "abandoned" ? "已撤回" : "已退回"} · {d.reason}
                        <br/><small>提交人 {d.submittedBy} · 操作人 {d.actor??"未记录"} · {d.updatedAt&&new Date(d.updatedAt).toLocaleString()} · {d.cr}</small>
                      </p>
                    ))}
                  <h3>校验记录</h3>
                  {info.checks.map((c) => (
                    <div className="on-version" key={c.id}>
                      <strong>
                        {
                          { publication: "发布复查", submission: "提交检查", preview: "预览检查" }[
                            c.kind
                          ]
                        }{" "}
                        · {c.issues.length ? "发现异常" : "通过"}
                      </strong>
                      <small>
                        {new Date(c.createdAt).toLocaleString()} ·{" "}
                        {Object.values(c.counts).reduce((a, b) => a + b, 0)} 条记录
                      </small>
                      <small>
                        {c.digest.slice(0, 12)}{" "}
                        {info.events.some((e) => e.receipt === c.id) ? "· 已发布" : ""}
                      </small>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
          {tab === 7 && (
            <Questions initialRoot={jump?.row?.id} graph={(row)=>navigate(8,row.concept,row)}
              key={model.id + model.active}
              info={info}
              draft={m}
              change={change}
              locked={locked || busy || !editor}
            />
          )}
          {(tab === 5 || tab === 6) && (
            <Integrations
              modeler={editor}
              canExport={canExport}
              key={model.id + "-" + tab + "-" + model.revision}
              discovery={tab === 6}
              info={info}
              dirty={dirty}
              reload={async (message) => {
                await reload(model.id);
                if(message) setMsg(message);
              }}
            />
          )}
          {tab===8&&<Explorer key={model.id+"-"+model.active} info={info} initial={jump} navigate={navigate} />}
          {tab===9&&<Instances key={model.id+"-"+model.active} info={info} app={{scope:JSON.stringify([account?.space,account?.subject,model.id]),initial:jump,navigate}} readOnly={!permitted("record")} run={saveRecord}/>}
          {tab === 3 && (
            <Instances
              key={model.id + "-" + model.active}
              info={info}
              run={run}
              readOnly={!permitted("record")}
            />
          )}
          {tab === 4 && (
            <div className="on-content">
              <div className="on-heading">
                <div>
                  <h2>本体附件</h2>
                  <p>RustFS 私有存储 · 单文件最大 5 MiB · 回读校验 SHA-256</p>
                </div>
                <label className="on-upload">
                  <FileUp size={16} />
                  上传附件
                  <input
                    hidden
                    type="file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      if (file.size > 5242880) {
                        setError("文件超出 5 MiB");
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () =>
                        run("file", { name: file.name, data: String(reader.result).split(",")[1] });
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
              </div>
              <p>勾选后随草稿一起审阅。取消引用不会删除历史版本的文件。</p>
              {(m.attachments ?? [])
                .filter(
                  (ref) =>
                    !info.assets.some(
                      (a) => a.id === ref.id && a.name === ref.name && a.sha === ref.sha,
                    ),
                )
                .map((ref) => (
                  <div className="on-alert" key={ref.id}>
                    {ref.name} · 引用失效
                    <button
                      type="button"
                      disabled={locked || busy}
                      onClick={() =>
                        change({ ...m, attachments: m.attachments?.filter((r) => r.id !== ref.id) })
                      }
                    >
                      解除引用
                    </button>
                  </div>
                ))}
              {info.assets.map((a) => (
                <div className="on-card on-list" key={a.id}>
                  <Files size={20} />
                  <div>
                    <h3>{a.name}</h3>
                    <small>
                      {a.size} B · {a.sha.slice(0, 16)}
                    </small>
                  </div>
                  <div className="on-spacer" />
                  <small>
                    {info.history
                      .filter((v) =>
                        v.body.attachments?.some((r) => r.id === a.id && r.sha === a.sha),
                      )
                      .map((v) => "v" + v.version)
                      .join(" · ")}
                  </small>
                  <label className="on-check">
                    <input
                      type="checkbox"
                      disabled={
                        locked ||
                        busy ||
                        (a.state !== "ready" && !m.attachments?.some((r) => r.id === a.id))
                      }
                      checked={m.attachments?.some((r) => r.id === a.id) ?? false}
                      onChange={(e) => {
                        const refs = (m.attachments ?? []).filter((r) => r.id !== a.id);
                        if (e.target.checked) refs.push({ id: a.id, name: a.name, sha: a.sha });
                        change({ ...m, attachments: refs });
                      }}
                    />
                    随版本发布
                  </label>
                  {a.state !== "ready" && (
                    <button
                      type="button"
                      onClick={() => run("reconcile", { asset: a.id }, "已重新核对文件")}
                    >
                      重新核对
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={a.state !== "ready"}
                    onClick={() =>
                      execute(async () => {
                        const result = await request<{ data: string; name: string }>("download", {
                          id: model.id,
                          asset: a.id,
                        });
                        download(
                          result.name,
                          new Blob([Uint8Array.from(atob(result.data), (ch) => ch.charCodeAt(0))]),
                        );
                      })
                    }
                  >
                    {a.state === "ready" ? "下载" : "等待回读，请重新上传"}
                  </button>
                </div>
              ))}
              {!info.assets.length && <div className="on-empty">尚未上传附件</div>}
            </div>
          )}
        </>
      )}
    </main>
  );
}
