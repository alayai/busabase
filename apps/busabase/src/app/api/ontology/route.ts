import { runWithLocalContext } from "busabase-core/context";
import { handle } from "busabase-core/ontology/service";
import { SourceError } from "busabase-core/ontology/connectors";
import { session, TeamError, teamMode, teamRequest } from "busabase-core/ontology/team";
import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import { resolveRelayPermissionContext } from "~/lib/relay-permission";
export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  const h = request.headers,
    host = h.get("host") ?? "",
    origin = h.get("origin");
  if (
    (teamMode()
      ? !process.env.ONTOLOGY_ORIGIN ||
        origin !== process.env.ONTOLOGY_ORIGIN ||
        host !== new URL(process.env.ONTOLOGY_ORIGIN).host
      : process.env.ONTOLOGY_LOCAL !== "1" ||
        !/^((127\.0\.0\.1)|localhost)(:\d+)?$/.test(host) ||
        (origin && origin !== "http://" + host)) ||
    h.get("x-ontology") !== "workbench" ||
    h.get("sec-fetch-site") === "cross-site" ||
    h.has("authorization") ||
    (h.has("x-forwarded-host") && h.get("x-forwarded-host") !== host) ||
    resolveRelayPermissionContext(h).permissionLevel
  ) {
    return Response.json({ error: "仅允许本机工作台访问" }, { status: 403 });
  }
  try {
    if (Number(h.get("content-length")) > 8_000_000) return new Response(null, { status: 413 });
    const body = await request.json();
    if (
      process.env.ONTOLOGY_READ_ONLY === "1" &&
      ![
        "list",
        "get",
        "instance-page",
        "sources",
        "candidates",
        "query-catalog",
        "query-plan",
        "query-ask",
        "query-execute",
        "query-cancel",
        "download",
        "team-list",
        "team-me",
      ].includes(body?.action)
    )
      return Response.json({ error: "维护期间仅开放读取" }, { status: 409 });
    const result = teamMode()
      ? await teamRequest(await session(request.cookies.get("ont_team")?.value ?? ""), body, () =>
          handle(body, request.signal),
        )
      : await runWithLocalContext({}, () => handle(body, request.signal));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof TeamError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof SourceError && /^HTTP_[0-9]{3}$/.test(e.code))
      return Response.json({error: e.code}, {status: 502});
    if (teamMode() && !(e instanceof ZodError)) {
      if (e instanceof Error && "code" in e && e.code === "NOT_FOUND")
        return Response.json({ error: "资源不可用" }, { status: 404 });
      return Response.json({ error: "操作未完成，请检查权限、数据或修订状态" }, { status: 409 });
    }
    if (e instanceof ZodError)
      return Response.json(
        { error: e.issues[0].path.join(".") + " " + e.issues[0].message },
        { status: 422 },
      );
    if (e instanceof Error && "code" in e && typeof e.code === "string" && /^[A-Z_]+$/.test(e.code))
      return Response.json({ error: e.message }, { status: e.code === "NOT_FOUND" ? 404 : 409 });
    console.error("[ontology]", e);
    return Response.json(
      { error: "处理失败，请检查 PostgreSQL、RustFS 和服务日志" },
      { status: 500 },
    );
  }
}
