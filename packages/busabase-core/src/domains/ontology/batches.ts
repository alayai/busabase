import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getContextSpaceId } from "../../context";
import type { DbInstance } from "../../db";
import { busabaseRecords as records } from "../../db/schema";

export const batchSize = 1000;
export const maxRows = 25000;

// Under READ COMMITTED, separate pages can reflect different commits. Verify the
// IDs and immutable heads against one statement before using the result.
export async function sameHeads(db: DbInstance, base: string, heads: Map<string, string>) {
  if (heads.size < batchSize) return true;
  const snapshot = await db
    .select({ id: records.id, head: records.headCommitId })
    .from(records)
    .where(
      and(
        eq(records.spaceId, getContextSpaceId()),
        eq(records.baseId, base),
        isNull(records.archivedAt),
      ),
    )
    .limit(maxRows + 1);
  return snapshot.length === heads.size && snapshot.every((r) => heads.get(r.id) === r.head);
}
