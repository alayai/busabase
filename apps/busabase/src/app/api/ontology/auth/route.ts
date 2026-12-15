import { createHash, randomBytes } from "node:crypto";
import { login, logout, session, teamMode } from "busabase-core/ontology/team";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { type NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
const fresh = () => randomBytes(32).toString("base64url");
const cookie = "ont_team";
const options = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.ONTOLOGY_ORIGIN?.startsWith("https:") ?? false,
};
function service() {
  const issuer = process.env.ONTOLOGY_ISSUER,
    origin = process.env.ONTOLOGY_ORIGIN,
    client = process.env.ONTOLOGY_CLIENT;
  if (!issuer || !origin || !client) throw Error("team configuration missing");
  for (const address of [issuer, origin]) {
    const url = new URL(address);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
      throw Error("invalid deployment address");
  }
  return {
    issuer,
    origin,
    client,
    callback: origin + "/api/ontology/auth",
    base: issuer + "/protocol/openid-connect/",
  };
}
export async function GET(req: NextRequest) {
  if (!teamMode())
    return NextResponse.json({ local: true }, { headers: { "Cache-Control": "no-store" } });
  const params = req.nextUrl.searchParams;
  const sessionToken = req.cookies.get(cookie)?.value ?? "";
  if (params.has("me")) {
    try {
      const m = await session(sessionToken);
      return NextResponse.json(
        { subject: m.subject, roles: m.roles, space: m.space, revision: m.revision },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      return NextResponse.json({ login: true }, { headers: { "Cache-Control": "no-store" } });
    }
  }
  try {
    const { issuer, origin, client, callback, base } = service();
    if (req.headers.get("host") !== new URL(origin).host)
      return new Response(null, { status: 403 });
    if (params.has("space")) {
      const space = params.get("space") ?? "";
      if (!/^team-[a-z0-9-]{1,48}$/.test(space)) return new Response(null, { status: 400 });
      const state = fresh(),
        nonce = fresh(),
        verifier = fresh();
      const redirect = new URL(base + "auth");
      redirect.search = new URLSearchParams({
        response_type: "code",
        scope: "openid",
        client_id: client,
        redirect_uri: callback,
        state,
        nonce,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        prompt: "login",
      }).toString();
      const response = NextResponse.redirect(redirect);
      response.cookies.set("ont_flow", [state, nonce, verifier, space].join("."), {
        ...options,
        maxAge: 300,
      });
      return response;
    }
    const [state, nonce, verifier, space] = req.cookies.get("ont_flow")?.value.split(".") ?? [];
    const code = params.get("code");
    if (!code || !nonce || !verifier || !space || !state || params.get("state") !== state)
      return new Response(null, { status: 400 });
    const r = await fetch(base + "token", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callback,
        code_verifier: verifier,
        client_id: client,
        ...(process.env.ONTOLOGY_CLIENT_SECRET
          ? { client_secret: process.env.ONTOLOGY_CLIENT_SECRET }
          : {}),
      }),
    });
    if (!r.ok) throw Error("login failed");
    const { id_token } = await r.json();
    const { payload } = await jwtVerify(id_token, createRemoteJWKSet(new URL(base + "certs")), {
      issuer,
      audience: client,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "nonce", "iat"],
    });
    if (
      !payload.sub ||
      payload.nonce !== nonce ||
      !payload.exp ||
      (payload.azp && payload.azp !== client)
    )
      throw Error("invalid login");
    if (sessionToken) await logout(sessionToken);
    const ttl = Math.min(3600, payload.exp - Math.floor(Date.now() / 1000));
    const token = await login(payload.sub, space, ttl);
    const response = NextResponse.redirect(origin + "/ontology");
    response.cookies.set(cookie, token, { ...options, maxAge: ttl });
    response.cookies.delete("ont_flow");
    return response;
  } catch {
    return NextResponse.redirect(
      new URL("/ontology?denied=1", process.env.ONTOLOGY_ORIGIN ?? req.url),
    );
  }
}
export async function POST(req: NextRequest) {
  if (
    !teamMode() ||
    req.headers.get("origin") !== process.env.ONTOLOGY_ORIGIN ||
    req.headers.get("x-ontology") !== "workbench"
  )
    return new Response(null, { status: 403 });
  await logout(req.cookies.get(cookie)?.value ?? "");
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(cookie);
  return response;
}
