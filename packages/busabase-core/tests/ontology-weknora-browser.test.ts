import { describe, expect, it } from "vitest";
import {
  wkId,
  documentInfo,
  documentPage,
  chunkPage,
} from "../src/domains/ontology/weknora-browser";

const scope = { tenant: "12", kb: "docs" };
const doc = {
  id: "d1",
  tenant_id: 12,
  knowledge_base_id: "docs",
  title: "采购制度",
  file_type: "pdf",
  parse_status: "completed",
  enable_status: "enabled",
  file_path: "private-location",
  metadata: { body: "secret" },
};
const part = {
  id: "c1",
  knowledge_id: "d1",
  knowledge_base_id: "docs",
  tenant_id: 12,
  chunk_index: 0,
  is_enabled: true,
  content: "正文不能出现在目录中",
  content_revision: 7,
};

describe("authorized WeKnora catalog", () => {
  it("limits metadata and handles an empty page", () => {
    const result = documentPage({ total: 11, data: [doc] }, scope, 1);
    expect(result.more).toBe(true);
    expect(result.items[0]).toEqual({
      id: "d1",
      title: "采购制度",
      format: "pdf",
      updatedAt: null,
      status: "completed",
      ready: true,
    });
    expect(JSON.stringify(result)).not.toContain("private-location");
    expect(documentPage({ data: null, total: 0 }, scope, 1)).toEqual({
      items: [],
      page: 1,
      total: 0,
      more: false,
    });
    expect(documentPage({ data: [doc], total: 11 }, scope, 2).more).toBe(false);
  });
  it("refuses a page containing any item outside the configured KB or tenant", () => {
    for (const change of [
      { knowledge_base_id: "other" },
      { tenant_id: 7 },
      { tenant_id: undefined },
    ]) {
      expect(() =>
        documentPage({ data: [doc, { ...doc, ...change }], total: 2 }, scope, 1),
      ).toThrow("SCOPE_DENIED");
      expect(() => chunkPage({ data: [{ ...part, ...change }], total: 1 }, scope, 1, "d1")).toThrow(
        "SCOPE_DENIED",
      );
    }
    expect(() => documentInfo(doc, scope, "different")).toThrow("SCOPE_DENIED");
    expect(() => chunkPage({ total: 1, data: [part] }, scope, 1, "different")).toThrow(
      "SCOPE_DENIED",
    );
  });
  it("does not permit inactive, unfinished or removed documents", () => {
    for (const change of [
      { parse_status: "failed" },
      { parse_status: "pending" },
      { enable_status: "disabled" },
      { deleted_at: "2026-12-16" },
    ]) {
      const row = { ...doc, ...change };
      expect(documentInfo(row, scope).ready).toBe(false);
      expect(() => documentInfo(row, scope, "d1")).toThrow("DOCUMENT_INACTIVE");
    }
  });
  it("omits text in all chunk rows, including disabled chunks", () => {
    const result = chunkPage(
      { total: 2, data: [part, { ...part, id: "c2", is_enabled: false }] },
      scope,
      1,
      "d1",
    );
    expect(result.items[0]).toMatchObject({ id: "c1", revision: 7, ready: true });
    expect(result.items[1]).toMatchObject({ ready: false, length: 0 });
    expect(JSON.stringify(result)).not.toContain(part.content);
  });
  it("rejects invalid identifiers, absent totals and oversized responses", () => {
    for (const item of ["", "?a", "/other", "..", "../secret", "x#y", "x/y", "x".repeat(129)])
      expect(wkId.safeParse(item).success).toBe(false);
    expect(() => documentPage({ data: [doc] }, scope, 1)).toThrow();
    expect(() => chunkPage({ data: Array(11).fill(part), total: 11 }, scope, 1, "d1")).toThrow();
  });
});
