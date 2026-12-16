"use client";

import { BookOpenCheck, Database, Plug, ChevronLeft, RefreshCw, Settings2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { request, type Summary } from "../client";
import { TeamGate, type Account } from "../team";
import "../workspace.css";
import "./hub.css";

type Kind = "auto" | "weknora";
type CatalogDatabase = { id: string; name: string };
type Settings = { endpoint: string; scope: string; tenant: string; auth: "api-key" | "bearer" };
type Source = {
  id: string;
  kind: string;
  name: string;
  ready: boolean;
  disabled: boolean;
  settings?: Settings;
  databaseName?: string;
};
type Registry = { id: string; kind: string; scopes: string[]; configured: boolean };
type Sources = { connections: Source[]; registry: Registry[] };
const names = { auto: "Auto-Ontology", weknora: "WeKnora" };
const errors: Record<string, string> = {
  AUTO_SCOPE_INVALID: "数据库不可用，请刷新数据库列表并重新选择。",
  SCOPE_DENIED: "无法读取所选范围，请核对令牌、资源 ID 和所属租户。",
  NO_VERIFIABLE_CHUNK: "未找到可用于验证新凭据的分块，已保留原连接。请先确认文档已解析并启用。",
  BAD_CONTRACT: "服务返回的数据格式不兼容，请核对地址和服务版本。",
  COMPILING: "远端模型正在编译，请稍后重试。",
  SOURCE_UNAVAILABLE: "连不到服务，请检查根地址、端口和服务运行状态。",
  BAD_CONFIGURATION: "服务地址或服务端连接配置无效。",
  SERVICE_UNAVAILABLE: "远端服务暂时不可用。",
};
function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : "操作失败";
  if (/^HTTP_\d{3}$/.test(text)) return "远端服务返回 HTTP " + text.slice(5);
  return errors[text] ?? text;
}
export default function Page() {
  return (
    <TeamGate>
      {(account) => (
        <Hub
          key={account ? account.space + account.subject + account.revision : "local"}
          account={account}
        />
      )}
    </TeamGate>
  );
}
function Hub({ account }: { account?: Account }) {
  const [models, setModels] = useState<Summary[]>([]);
  const [selected, select] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const allowed = !account || account.roles.includes("source");
  useEffect(() => {
    document.title = "第三方集成 · New Ontology";
    if (!allowed) return;
    const abort = new AbortController();
    request<{ models: Summary[] }>("list", {}, abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return;
        const active = result.models.filter((m) => !m.archived);
        const node = new URLSearchParams(location.search).get("node");
        setModels(active);
        select(active.find((m) => m.id === node)?.id ?? active[0]?.id ?? "");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [allowed]);
  return (
    <main className="on-app on-hub">
      <header className="on-top">
        <Link href="/ontology">
          <ChevronLeft size={16} /> 本体库
        </Link>
        <strong>New Ontology</strong>
      </header>
      <section className="on-home">
        <div className="on-hero">
          <div>
            <div className="on-kicker">工作区 / 连接管理</div>
            <h1>第三方集成</h1>
            <p>从 Auto-Ontology 导入模型定义，从 WeKnora 读取文档证据。</p>
          </div>
          {!!models.length && (
            <label>
              目标本体
              <select value={selected} onChange={(e) => select(e.target.value)}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {!allowed ? (
          <p>需要来源管理权限才能配置连接。</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : loading ? (
          <p>正在读取本体…</p>
        ) : !selected ? (
          <p>
            请先在本体库创建一个本体，然后为它添加来源。<Link href="/ontology">前往本体库</Link>
          </p>
        ) : (
          <ModelConnections key={selected} id={selected} local={!account} />
        )}
      </section>
    </main>
  );
}
function ModelConnections({ id, local }: { id: string; local: boolean }) {
  const [data, setData] = useState<Sources>();
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    request<Sources>("sources", { id }, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(errorText(e));
      });
    return () => abort.abort();
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>正在加载连接…</p>;
  const refresh = async () => setData(await request<Sources>("sources", { id }));
  return (
    <div className="hub-grid">
      {(["auto", "weknora"] as const).map((kind) => (
        <Provider
          key={kind}
          {...{ kind, id, local, refresh }}
          sources={data.connections.filter((s) => s.kind === kind)}
          registry={data.registry.filter((s) => s.kind === kind)}
        />
      ))}
    </div>
  );
}
type ProviderProps = {
  kind: Kind;
  id: string;
  local: boolean;
  sources: Source[];
  registry: Registry[];
  refresh: () => Promise<void>;
};
function Provider({ kind, id, local, sources, registry, refresh }: ProviderProps) {
  const wk = kind === "weknora";
  const scopeLabel = wk ? "知识库 ID" : "数据库";
  const [form, showForm] = useState(false);
  const [editing, setEditing] = useState<Source>();
  const [databases, setDatabases] = useState<CatalogDatabase[]>();
  const [rotating, setRotating] = useState(false);
  const [profile, pickProfile] = useState(local ? "" : (registry[0]?.id ?? ""));
  const [endpoint, setEndpoint] = useState("");
  const [scope, setScope] = useState("");
  const [tenant, setTenant] = useState("");
  const [name, setName] = useState("");
  const [auth, setAuth] = useState<Settings["auth"]>("api-key");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState(false);
  const registered = registry.find((p) => p.id === profile);
  const direct = local && !profile;
  function resetCatalog() {
    setDatabases(undefined);
    setScope("");
    setMessage("");
  }
  function catalogParams() {
    return direct
      ? {
          source: editing?.id,
          access: token.trim()
            ? { endpoint: endpoint.trim(), auth, token: token.trim() }
            : undefined,
        }
      : { profile };
  }
  async function fetchCatalog(args: object, current?: Source) {
    resetCatalog();
    const result = await request<{ databases: CatalogDatabase[] }>("auto-databases", {
      id,
      ...args,
    });
    setDatabases(result.databases);
    const match = result.databases.find((db) => db.id === current?.settings?.scope);
    setScope(match?.id ?? "");
    return result.databases.length
      ? ""
      : "没有可用数据库，请检查 Auto-Ontology 的数据源采集状态和目录读取权限。";
  }
  function open(source?: Source) {
    const details = source?.settings;
    setEditing(source);
    setDatabases(undefined);
    setRotating(!!details);
    setName(source?.name ?? "");
    setToken("");
    setEndpoint(details?.endpoint ?? "");
    setScope(wk ? (details?.scope ?? "") : "");
    setTenant(details?.tenant ?? "");
    setAuth(details?.auth ?? "api-key");
    pickProfile(local ? "" : (registry[0]?.id ?? ""));
    setMessage("");
    showForm(true);
    if (!wk && source) void perform(() => fetchCatalog({ source: source.id }, source));
  }
  async function perform(work: () => Promise<string>) {
    setBusy(true);
    setMessage("");
    setFailure(false);
    try {
      setMessage(await work());
    } catch (e) {
      setFailure(true);
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    let result = "连接已保存。点击测试读取，确认所选资源可以访问。";
    if (!wk && direct) {
      await request("auto-connect", { id, name, database: scope, ...catalogParams() });
    } else if (direct) {
      const { verifiedChunks } = await request<{ verifiedChunks: boolean }>("source-connect", {
        id,
        name,
        connection: {
          kind,
          endpoint: endpoint.trim(),
          scope,
          auth,
          tenant: wk ? tenant : "",
          token,
        },
      });
      result = verifiedChunks
        ? "已验证知识库、文档及分块读取权限，连接已保存。"
        : "已验证知识库和文档列表，连接已保存。暂未找到可验证的分块。";
    } else {
      await request("source-add", {
        id,
        name,
        config: { kind, profile, [wk ? "kb" : "database"]: scope },
      });
    }
    setToken("");
    setEditing(undefined);
    showForm(false);
    await refresh();
    return result;
  }
  const icon = wk ? <BookOpenCheck size={24} /> : <Database size={24} />;
  return (
    <article className="on-card hub-provider" aria-label={names[kind]}>
      <div className="hub-title">
        {icon}
        <h2>{names[kind]}</h2>
      </div>
      <p>{wk ? "检索知识库、提取候选并回查原文。" : "读取授权数据库的对象、字段和关系。"}</p>
      <div className="hub-list">
        {!sources.length && <p>当前本体尚未添加{wk ? "知识库" : "模型目录"}。</p>}
        {[...sources]
          .sort((a, b) => Number(a.disabled) - Number(b.disabled))
          .map((s) => (
            <div className="hub-source" key={s.id}>
              <strong>{s.name}</strong>{" "}
              <small>{s.disabled ? "已停用" : s.ready ? "已登记" : "配置不可用"}</small>
              {s.settings && (
                <p>
                  {s.settings.endpoint} · {scopeLabel}{" "}
                  {wk
                    ? s.settings.scope
                    : (s.databaseName ?? (s.disabled ? "原连接" : "待重新选择"))}
                </p>
              )}
              {!s.settings && s.databaseName && <p>数据库 {s.databaseName}</p>}
              <div className="on-line">
                <button
                  className="outline"
                  disabled={busy || s.disabled}
                  onClick={() =>
                    perform(
                      async () =>
                        s.name +
                        " · " +
                        (
                          await request<{ capability: string }>("source-probe", {
                            id,
                            source: s.id,
                          })
                        ).capability,
                    )
                  }
                >
                  测试读取
                </button>
                {s.settings && (wk || !s.disabled) && (
                  <button disabled={busy} onClick={() => open(s)}>
                    <Settings2 size={15} />
                    {wk ? "更新凭据" : "编辑连接"}
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      await request("source-toggle", { id, source: s.id, disabled: !s.disabled });
                      await refresh();
                      return s.name + (s.disabled ? " 已启用" : " 已停用");
                    })
                  }
                >
                  {s.disabled ? "启用" : "停用"}
                </button>
              </div>
            </div>
          ))}
      </div>
      {form ? (
        <form
          className="hub-form"
          onSubmit={(e) => {
            e.preventDefault();
            void perform(save);
          }}
        >
          <fieldset disabled={busy}>
            {!!registry.length && (
              <label>
                配置方式
                <select
                  disabled={rotating}
                  value={profile}
                  onChange={(e) => {
                    pickProfile(e.target.value);
                    resetCatalog();
                    setToken("");
                  }}
                >
                  {local && <option value="">填写服务地址与凭据</option>}
                  {registry.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.configured}>
                      {p.id}
                      {!p.configured ? "（缺少服务端凭据）" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              连接名称
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={100}
                placeholder={wk ? "例如：质检文档" : "例如：采购目录"}
              />
            </label>
            {direct && (
              <label>
                服务根地址
                <input
                  readOnly={rotating}
                  type="url"
                  value={endpoint}
                  onChange={(e) => {
                    setEndpoint(e.target.value);
                    if (!wk) resetCatalog();
                  }}
                  required
                  placeholder={wk ? "http://127.0.0.1:18082" : "http://127.0.0.1:3000"}
                />
              </label>
            )}
            {wk && (
              <label>
                知识库 ID
                {direct ? (
                  <input
                    readOnly={rotating}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    required
                    maxLength={128}
                  />
                ) : (
                  <select required value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="">选择授权范围</option>
                    {registered?.scopes.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                )}
              </label>
            )}
            {direct && (
              <>
                {wk && (
                  <label>
                    租户 ID（平台 API Key 必填）
                    <input
                      readOnly={rotating}
                      value={tenant}
                      onChange={(e) => setTenant(e.target.value)}
                      maxLength={100}
                    />
                  </label>
                )}
                <label>
                  凭据类型
                  <select
                    disabled={rotating}
                    value={auth}
                    onChange={(e) => {
                      setAuth(e.target.value as Settings["auth"]);
                      setToken("");
                      if (!wk) resetCatalog();
                    }}
                  >
                    <option value="api-key">
                      {wk ? "知识库 API Key" : "API Token（X-API-Key）"}
                    </option>
                    <option value="bearer">
                      {wk ? "用户访问令牌（Bearer JWT）" : "API Token（Bearer）"}
                    </option>
                  </select>
                </label>
                <label>
                  访问凭据
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                      if (!wk) resetCatalog();
                    }}
                    placeholder={!wk && rotating ? "留空沿用已保存的凭据" : undefined}
                    required={wk || !rotating}
                    maxLength={8192}
                  />
                </label>
                <small>
                  {wk
                    ? "在 WeKnora 的 API 集成设置中创建含 retrieve 权限的 Key。用户访问令牌过期后需更新；Slack App Token（xapp-…）仅用于 Slack 渠道。"
                    : "在 Auto-Ontology 的 Account → API Tokens 创建令牌，账号需要读取编译状态和导出所选模型的权限。"}
                </small>
              </>
            )}
            {!wk && (
              <div className="hub-catalog">
                <label>
                  数据库名称
                  <select
                    required
                    value={scope}
                    disabled={!databases?.length}
                    onChange={(e) => setScope(e.target.value)}
                  >
                    <option value="">
                      {databases?.length
                        ? "选择数据库"
                        : databases
                          ? "暂无可用数据库"
                          : "待读取数据库列表"}
                    </option>
                    {databases?.map((db) => (
                      <option value={db.id} key={db.id}>
                        {db.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="outline"
                  disabled={
                    busy ||
                    (direct
                      ? !endpoint.trim() || (!editing && !token.trim())
                      : !registered?.configured)
                  }
                  onClick={() => perform(() => fetchCatalog(catalogParams(), editing))}
                >
                  <RefreshCw size={15} />
                  {databases ? "刷新列表" : "读取数据库"}
                </button>
              </div>
            )}
            <div className="on-line">
              <button className="primary" type="submit" disabled={!scope || busy}>
                {!wk && editing && scope && editing.settings?.scope !== scope
                  ? "切换数据库并保存"
                  : "保存连接"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setToken("");
                  showForm(false);
                }}
              >
                取消
              </button>
            </div>
          </fieldset>
        </form>
      ) : (
        <div className="on-line">
          {local || registry.some((p) => p.configured) ? (
            <button className="outline" disabled={busy} onClick={() => open()}>
              <Plug size={16} /> 添加连接
            </button>
          ) : (
            <p>请由管理员配置此服务的地址、授权范围和凭据。</p>
          )}
          <Link
            href={
              "/ontology?node=" + encodeURIComponent(id) + (wk ? "&evidence=1" : "&discovery=1")
            }
          >
            {wk ? "打开文档与证据" : "打开建模建议"} →
          </Link>
        </div>
      )}
      {!!message && (
        <p className={failure ? "hub-error" : "hub-result"} role={failure ? "alert" : "status"}>
          {message}
        </p>
      )}
    </article>
  );
}
