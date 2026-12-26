// Generated from packages/contracts/openapi.json by bun run generate.

import type { Snapshot, Op } from "../contracts/api.ts";
export function syncClient(
  request: <T>(path: string, body?: unknown, method?: string) => Promise<T>,
) {
  return {
    limit: 500,
    changes: (after: number) => request<Snapshot>("changes?after=" + after),
    upload: (operations: Op[]) =>
      request<{ conflicts: Op[] }>("operations", { operations }, "POST"),
  };
}
