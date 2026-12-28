// Generated from packages/contracts/openapi.json by bun run generate.

import type { Snapshot } from "../contracts/api.ts";
import type { ArticleOp, Op } from "../contracts/operations.ts";
export function syncClient(
  request: <T>(path: string, body?: unknown, method?: string) => Promise<T>,
) {
  return {
    limit: 500,
    changes: (after: number) => request<Snapshot>("changes?after=" + after),
    upload: (operations: Op[]) =>
      request<{ conflicts: ArticleOp[] }>("operations", { operations }, "POST"),
  };
}
