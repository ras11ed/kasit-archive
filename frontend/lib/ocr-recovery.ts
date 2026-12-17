import { createHash } from "node:crypto";
import { emptyPages } from "./extraction";

// Bind confirmation to this document and the exact extraction shown to the reviewer.
export function replacementKey(
  id: string,
  units: { unitId: string; content: string }[],
) {
  if (emptyPages(units).length === units.length) return undefined;
  const hash = createHash("sha256").update(id);
  for (const unit of units)
    hash.update(JSON.stringify([unit.unitId, unit.content]));
  return hash.digest("hex");
}
