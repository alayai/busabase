"use client";
import { useEffect, useState } from "react";
import type { BlockChange } from "busabase-core/ontology/wk-delta";
import type { Impact } from "busabase-core/ontology/wk-impact";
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
type Clock={minutes:number;next?:string;last?:{id:string;state:string;at:string;counts?:Record<string,number>}};
function Schedule({id,source,perform}:{id:string;source:string;perform:(fn:()=>Promise<void>)=>Promise<void>}){
 const [value,set]=useState<Clock>();
 const [error,warn]=useState(false);
 useEffect(()=>{
   const ctl=new AbortController();
   const update=()=>request<Clock>("wk-sync-clock",{id,source},ctl.signal).then(v=>{if(!ctl.signal.aborted){set(v);warn(false)}}).catch(()=>{if(!ctl.signal.aborted)warn(true)});
   void update();
   const timer=setInterval(update,60000);
   return ()=>{ctl.abort();clearInterval(timer)};
 },[id,source]);
 const last=value?.last;
 return <div>
  <label>自动同步间隔<select disabled={!value} value={value?.minutes??0} onChange={e=>{const minutes=Number(e.target.value);void perform(async()=>set(await request<Clock>("wk-sync-schedule",{id,source,minutes})))}}>
   {[0,15,60,360,1440].map(v=><option value={v} key={v}>{v?"每 "+v+" 分钟":"关闭"}</option>)}
  </select></label>
  {error&&<p role="alert">无法读取同步安排</p>}
  {value?.next&&<small>下次计划 {new Date(value.next).toLocaleString()} · 需要后台进程</small>}
  {last&&<p role="status">最近通知 · {new Date(last.at).toLocaleString()} · {last.state==="failed"?"同步失败，请复核来源":Object.entries(label).filter(([k])=>k!=="unchanged").map(([k,t])=>t+" "+(last.counts?.[k]??0)).join(" · ")}</p>}
 </div>
}
export function KnowledgeSync({
  id,
  source,
  remaining,
  revision,
  reload,
  accept,
  explain,
  perform,
}: {
  id: string;
  source: string;
  remaining: number;
  revision: number;
  reload: (message?: string) => Promise<void>;
  accept: (v: VerifiedWindow[]) => void;
  explain: (error: unknown) => string;
  perform: (work: () => Promise<void>) => Promise<void>;
}) {
  const [task, set] = useState<Task | null>();
  const [poll, update] = useState<{ job?: string }>({});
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
    void read(poll.job);
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [id, source, poll, explain]);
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
      update(result.state === "queued" ? { job: result.id } : {});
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
      <Schedule id={id} source={source} perform={perform}/>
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
          <button type="button" onClick={() => update({})}>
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
          <ImpactReview
            key={task.id + revision}
            id={id}
            job={task.id}
            source={source}
            revision={revision}
            reload={reload}
            perform={perform}
            explain={explain}
          />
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

type Preview = {
  unavailable?: boolean;
  options: { key: string; document: string; chunk: string; start: number; revision: number }[];
  key?: string;
  pinned?: string;
  rows?: (Impact & { excerpt?: string })[];
};
const states = {
  review: "可采纳",
  locked: "已锁定",
  ignored: "已忽略",
  manual: "人工修改",
  ambiguous: "需人工核实",
  unavailable: "原文停用或移除",
  missing: "模型项已移除",
  unchanged: "与草稿一致",
};
function ImpactReview({
  id,
  job,
  source,
  revision,
  reload,
  perform,
  explain,
}: Pick<
  Parameters<typeof KnowledgeSync>[0],
  "id" | "source" | "revision" | "reload" | "perform" | "explain"
> & { job: string }) {
  const [preview, set] = useState<Preview>();
  const [selected, select] = useState<string[]>([]);
  const [choice, choose] = useState<{ key?: string }>({});
  const [error, warn] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    warn("");
    set(undefined);
    select([]);
    request<Preview>("wk-sync-impact", { id, job, source, revision, key: choice.key }, ac.signal)
      .then((r) => {
        if (!ac.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!ac.signal.aborted) warn(explain(e));
      });
    return () => ac.abort();
  }, [id, job, source, revision, choice, explain]);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button type="button" onClick={() => choose({})}>
          重查影响
        </button>
      </p>
    );
  if (!preview) return <p role="status">正在核对已采纳的文档依据…</p>;
  if (!preview.options.length) return <p>已采纳的文档依据没有待核对的变化。</p>;
  return (
    <section aria-label="受影响的模型项">
      <h4>受影响的模型项</h4>
      <p>本地规则根据已采纳的文档依据生成建议。请核对原文，勾选需要写入草稿的字段。</p>
      <select
        aria-label="变更依据"
        value={preview.key}
        onChange={(e) => choose({ key: e.target.value })}
      >
        {preview.options.map((o) => (
          <option key={o.key} value={o.key}>
            草稿 {o.revision} · {o.document} · {o.chunk} · 起点 {o.start}
          </option>
        ))}
      </select>
      {preview.unavailable ? (
        <p role="alert">这条依据的原文或位置已失效，请重新同步并定位。你仍可从上方选择其他依据。</p>
      ) : !preview.rows?.length ? (
        <p>没有能够定位到已采纳字段的规则，请重新核对原文。</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", overflowWrap: "anywhere" }}>
            <thead>
              <tr>
                {["字段与原文", "上次采纳", "当前草稿", "建议值", "状态"].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.path}>
                  <td>
                    <label className="on-check">
                      <input
                        type="checkbox"
                        disabled={r.state !== "review"}
                        checked={selected.includes(r.path)}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...selected, r.path]
                              : selected.filter((p) => p !== r.path),
                          )
                        }
                      />
                      {r.label} · {r.field}
                    </label>
                    {r.proof && (
                      <small>
                        {r.excerpt}（{r.proof.start}–{r.proof.end}）
                      </small>
                    )}
                  </td>
                  <td>{r.prior}</td>
                  <td>{r.current}</td>
                  <td>{r.proposed}</td>
                  <td>{states[r.state]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button
        type="button"
        disabled={!selected.length || !preview.pinned}
        onClick={() =>
          perform(async () => {
            await request("wk-sync-apply", {
              id,
              source,
              job,
              revision,
              key: preview.key,
              pinned: preview.pinned,
              selected,
            });
            await reload("已采纳 " + selected.length + " 项文档变更至草稿，请检查并提交审阅。");
          })
        }
      >
        采纳文档变更（{selected.length}）
      </button>
    </section>
  );
}
