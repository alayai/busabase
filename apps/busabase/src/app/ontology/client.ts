import type { Issue, Model, Row, Source } from "busabase-core/ontology/model";
export type Summary = {
  id: string;
  name: string;
  slug: string;
  active: number;
  pending: string | null;
  archived: string | null;
  revision: number;
};
export type Info = {
  name: string;
  model: {
    id: string;
    namespace: string;
    draft: Model;
    revision: number;
    active: number;
    pending: string | null;
    restoredFrom: number | null;
  };
  sources: Source[];
  live: { issues: Issue[]; rows: Row[]; counts?:Record<string,number> };
  history: {
    body: Model;
    version: number;
    message: string;
    digest: string;
    cr: string;
    createdAt: string;
    reviewer: string;
    restoredFrom: number | null;
  }[];
  pending?: { id: string; message: string; status: string };
  draftDigest: string;
  activeDigest: string | null;
  checks: {
    kind: string;
    digest: string;
    createdAt: string;
    counts: Record<string, number>;
    issues: Issue[];
    id: string;
  }[];
  events: { cr: string; receipt: string; version: number }[];
  decisions: { cr: string; reason: string | null; status: string;actor?:string|null;submittedBy?:string;updatedAt?:string }[];
  assets: { id: string; name: string; size: number; state: string; sha: string }[];
};
export async function request<T = unknown>(
  action: string,
  body: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/ontology", {
    signal,
    method: "POST",
    headers: { "content-type": "application/json", "x-ontology": "workbench" },
    body: JSON.stringify({ ...body, action }),
  });
  const result = await response.json().catch(() => ({ error: "服务不可用 · " + response.status }));
  if(response.status===401)window.dispatchEvent(new Event("ontology-logout"))
  if (!response.ok) throw new Error(result.error);
  return result;
}
