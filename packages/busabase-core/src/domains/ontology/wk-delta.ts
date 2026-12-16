export type DocumentStamp = { id: string; ready: boolean; digest: string };
export type BlockStamp = {
  document: string;
  chunk: string;
  index: number;
  revision: number;
  digest: string;
  ready: boolean;
};
export type BlockChange = {
  document: string;
  chunk: string;
  index: number;
  revision: number;
  state: "added" | "updated" | "removed" | "disabled";
};
export function compareBlocks(
  previous: BlockStamp[],
  current: BlockStamp[],
  docs: DocumentStamp[],
) {
  const id = (x: BlockStamp) => JSON.stringify([x.document, x.chunk]);
  const old = new Map(previous.filter((b) => b.ready).map((x) => [id(x), x]));
  const changes: BlockChange[] = [];
  const counts = { added: 0, updated: 0, removed: 0, disabled: 0, unchanged: 0 };
  const add = (b: BlockStamp, state: BlockChange["state"]) => {
    counts[state]++;
    changes.push({
      document: b.document,
      chunk: b.chunk,
      index: b.index,
      revision: b.revision,
      state,
    });
  };
  for (const block of current) {
    const prior = old.get(id(block));
    if (block.ready) {
      if (!prior) add(block, "added");
      else if (prior.revision !== block.revision || prior.digest !== block.digest)
        add(block, "updated");
      else counts.unchanged++;
    } else if (prior) add(block, "disabled");
    old.delete(id(block));
  }
  const disabled = new Set(docs.filter((d) => !d.ready).map((d) => d.id));
  for (const prior of old.values())
    add(prior, disabled.has(prior.document) ? "disabled" : "removed");
  return { counts, changes };
}
