import { createHash } from "node:crypto";

/** A stable id for a finding, so the same opportunity seen tomorrow is recognised. */
export function stableId(source: string, url: string): string {
  return createHash("sha1").update(`${source}::${url}`).digest("hex").slice(0, 16);
}
