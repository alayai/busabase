"use client";
import { LogIn, LogOut, RefreshCw, Save, UserMinus, Users, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { request } from "./client";
import "./team.css";
export type Account = { subject: string; roles: string[]; space: string; revision: number };
type Member = Account & { models: string[]; sources: string[]; denied: string[] };
type Directory = {
  people: Member[];
  events: {
    id: string;
    subject: string;
    action: string;
    resource: string;
    decision: string;
    createdAt: string;
    detail: object;
  }[];
  models: { id: string; name: string }[];
  sources: { id: string; name: string }[];
};
const names: Record<string, string> = {
  admin: "授权管理",
  modeler: "建模",
  reviewer: "复核发布",
  source: "来源管理",
  reader: "业务读取",
  record: "记录维护",
  export: "导出",
  agent: "只读 Agent",
};
const endpoint = "/api/ontology/auth";
export function TeamGate({ children }: { children: (account?: Account) => ReactNode }) {
  const [state, set] = useState<Account | "local" | "login" | "error">(),
    [space, choose] = useState("team-demo");
  useEffect(() => {
    let live = true,
      team = false;
    async function verify() {
      try {
        const response = await fetch(endpoint + "?me=1", { cache: "no-store" });
        if (!response.ok) throw Error();
        const result = await response.json();
        if (live) {
          team = !result.local;
          set(result.local ? "local" : result.login ? "login" : result);
        }
      } catch {
        if (live) set("error");
      }
    }
    const focus = () => {
      if (team) void verify();
    };
    const reset = () => set("login");
    const tick = setInterval(focus, 15000);
    window.addEventListener("focus", focus);
    window.addEventListener("ontology-logout", reset);
    void verify();
    return () => {
      live = false;
      clearInterval(tick);
      window.removeEventListener("focus", focus);
      window.removeEventListener("ontology-logout", reset);
    };
  }, []);
  if (!state) return <main className="on-app on-empty">正在验证身份…</main>;
  if (state === "error")
    return (
      <main className="on-app on-empty">
        <button type="button" onClick={() => location.reload()}>
          <RefreshCw size={16} />
          重新连接
        </button>
      </main>
    );
  if (state === "login")
    return (
      <main className="on-app">
        <form className="ont-login" method="get" action={endpoint}>
          <h2>New Ontology</h2>
          <label>
            团队空间
            <input
              type="text"
              name="space"
              required
              pattern="team-[a-z0-9\-]+"
              value={space}
              onChange={(e) => choose(e.target.value)}
            />
          </label>
          {location.search.includes("denied") && <p role="alert">登录失败或尚未获得空间授权</p>}
          <button className="primary" type="submit">
            <LogIn size={15} />
            团队登录
          </button>
        </form>
      </main>
    );
  return children(state === "local" ? undefined : state);
}
const blank: Member = {
  space: "",
  subject: "",
  roles: ["reader"],
  revision: 0,
  models: [],
  sources: [],
  denied: [],
};
export function TeamBar({ account }: { account: Account }) {
  const [open, toggle] = useState(false),
    [directory, set] = useState<Directory>(),
    [selection, edit] = useState(blank),
    [message, note] = useState(""),
    [search, filter] = useState("");
  const load = useCallback(async () => {
    try {
      set(await request("team-list"));
    } catch (e) {
      note((e as Error).message);
    }
  }, []);
  const submit = async (revoke = false) => {
    if (!selection.subject || selection.subject === account.subject) return;
    if (revoke && !confirm("确认撤销此成员全部权限？")) return;
    try {
      await request("team-grant", { ...selection, roles: revoke ? [] : selection.roles });
      await load();
      edit(blank);
      note("授权已更新，旧会话已失效");
    } catch (e) {
      note((e as Error).message);
    }
  };
  return (
    <>
      <small>
        {account.subject.slice(0, 12)} · {account.roles.map((k) => names[k]).join(" / ")}
      </small>
      {account.roles.includes("admin") && (
        <button
          type="button"
          className="outline"
          onClick={() => {
            toggle(true);
            void load();
          }}
        >
          <Users size={15} />
          成员与审计
        </button>
      )}
      <button
        type="button"
        onClick={async () => {
          await fetch(endpoint, { method: "POST", headers: { "x-ontology": "workbench" } });
          location.replace("/ontology");
        }}
      >
        <LogOut size={15} />
        退出
      </button>
      {open && (
        <div className="ont-team">
          <div className="on-line">
            <h2>{account.space} · 成员与审计</h2>
            <div className="on-spacer" />
            <button type="button" title="刷新授权" onClick={load}>
              <RefreshCw size={16} />
            </button>
            <button type="button" title="关闭" onClick={() => toggle(false)}>
              <X size={18} />
            </button>
          </div>
          <div className="ont-columns">
            <section>
              <h3>空间成员</h3>
              <button type="button" onClick={() => edit(blank)}>
                新增成员
              </button>
              {directory?.people.map((m) => (
                <button
                  type="button"
                  key={m.subject}
                  className={selection.subject === m.subject ? "active" : ""}
                  onClick={() => edit(m)}
                  disabled={m.subject === account.subject}
                >
                  {m.subject}
                  <small>{m.roles.map((r) => names[r]).join(" · ") || "已撤权"}</small>
                </button>
              ))}
            </section>
            <section>
              <label>
                身份标识 sub
                <input
                  value={selection.subject}
                  disabled={!!selection.revision}
                  onChange={(e) => edit({ ...selection, subject: e.target.value })}
                />
              </label>
              <div className="ont-roles">
                {Object.entries(names).map(([id, name]) => (
                  <label key={id} className="on-check">
                    <input
                      type="checkbox"
                      checked={selection.roles.includes(id)}
                      onChange={(e) =>
                        edit({
                          ...selection,
                          roles: e.target.checked
                            ? [...selection.roles, id]
                            : selection.roles.filter((r) => r !== id),
                        })
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
              {(["models", "sources", "denied"] as const).map((k) => (
                <label key={k}>
                  {{ models: "本体 ID", sources: "来源与附件 ID", denied: "排除记录或字段 ID" }[k]}
                  <input
                    key={selection.subject + k + selection.revision}
                    defaultValue={selection[k].join(",")}
                    placeholder={k === "denied" ? "ID, ID" : "ID, ID 或 *"}
                    onChange={(e) =>
                      edit({
                        ...selection,
                        [k]: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                </label>
              ))}
              <details>
                <summary>资源标识</summary>
                {[...(directory?.models ?? []), ...(directory?.sources ?? [])].map((r) => (
                  <p key={r.id}>
                    {r.name} · {r.id}
                  </p>
                ))}
              </details>
              <button
                type="button"
                className="primary"
                disabled={!selection.subject}
                onClick={() => submit()}
              >
                <Save size={15} />
                保存授权
              </button>
              <button type="button" disabled={!selection.revision} onClick={() => submit(true)}>
                <UserMinus size={15} />
                撤销授权
              </button>
              <p role="status">{message}</p>
            </section>
          </div>
          <div className="on-line">
            <h3>审计记录</h3>
            <input
              placeholder="成员、操作或追踪 ID"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          {directory?.events
            .filter((e) => JSON.stringify(e).includes(search))
            .map((e) => (
              <details key={e.id}>
                <summary>
                  {new Date(e.createdAt).toLocaleString()} · {e.subject} · {e.action} ·{" "}
                  {e.decision === "allow" ? "允许" : "拒绝"}
                </summary>
                <small>
                  {e.resource} · {e.id} · {JSON.stringify(e.detail)}
                </small>
              </details>
            ))}
        </div>
      )}
    </>
  );
}
