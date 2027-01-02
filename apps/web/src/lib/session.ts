import { QueryClient } from "@tanstack/react-query";
import * as Schema from "effect/Schema";
import { openDB } from "idb";
import type { DBSchema } from "idb";
import { useEffect, useSyncExternalStore } from "react";

import { syncClient } from "../../../../packages/clients/sync";
import {
  commitPage,
  normalizeSnapshot,
  optimistic,
  unchanged,
} from "./library";
import type { ArticleOp, LocalCopy, Snapshot, Op } from "./library";

interface Storage extends DBSchema {
  library: { key: string; value: LocalCopy };
}
const database = () =>
  openDB<Storage>("yomu", 1, {
    upgrade(db) {
      db.createObjectStore("library");
    },
  });
const pairInput = Schema.Struct({
  name: Schema.NonEmptyString,
  code: Schema.NonEmptyString,
  web: Schema.Literal(true),
});
const device = Schema.Struct({ deviceId: Schema.NonEmptyString });
export const queries = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const listeners = new Set<() => void>();
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("yomu-session")
    : null;
interface State {
  library?: Snapshot;
  status: "loading" | "paired" | "login";
  offline: boolean;
  pending: number;
  conflicts: ArticleOp[];
  error: string;
  deviceId: string;
}
const empty: State = {
  status: "loading",
  offline: false,
  pending: 0,
  conflicts: [],
  error: "",
  deviceId: "",
};
let state = empty;
let demo = false;
let busy = false;
let repeat = false;
let timer: number | undefined;
function update(values: Partial<State>) {
  state = { ...state, ...values };
  for (const listener of listeners) {
    listener();
  }
}
function show(local: LocalCopy) {
  update({
    status: "paired",
    library:
      local.snapshot &&
      optimistic(normalizeSnapshot(local.snapshot), local.pending),
    pending: local.pending.length,
    conflicts: local.conflicts,
    deviceId: local.deviceId,
  });
}
async function localCopy() {
  const db = await database();
  try {
    return await db.get("library", "copy");
  } finally {
    db.close();
  }
}
// The database transaction prevents another tab's offline edits from being overwritten.
async function mutate(
  transform: (existing: LocalCopy) => LocalCopy,
  expected = state.deviceId
) {
  const db = await database();
  try {
    const tx = db.transaction("library", "readwrite");
    const local = await tx.store.get("copy");
    if (!local || local.deviceId !== expected) {
      return;
    }
    const next = transform(local);
    await tx.store.put(next, "copy");
    await tx.done;
    show(next);
    channel?.postMessage("refresh");
  } finally {
    db.close();
  }
}
async function clear() {
  const db = await database();
  await db.clear("library");
  db.close();
  queries.clear();
  update({ ...empty, status: "login" });
  channel?.postMessage("clear");
}
if (channel) {
  channel.addEventListener("message", async ({ data }) => {
    if (demo) {
      return;
    }
    if (data === "clear") {
      queries.clear();
      update({ ...empty, status: "login" });
      return;
    }
    const local = await localCopy();
    if (local) {
      show(local);
    }
  });
}
export function errorText(error: unknown) {
  if (error instanceof TypeError || error instanceof DOMException) {
    return "接続を確認して、もう一度お試しください。";
  }
  return error instanceof Error ? error.message : "処理できませんでした。";
}
async function requireSuccess(response: Response, path: string) {
  if (!response.ok) {
    if (response.status === 401 && path !== "pair") {
      await clear();
    }
    const { error } = await response.json().catch(() => ({ error: undefined }));
    throw new Error(
      typeof error === "string"
        ? error
        : `処理できませんでした（${response.status}）`
    );
  }
}
const requestTimeout = new Map([
  ["agent", 165_000],
  ["chat", 165_000],
  ["translate", 120_000],
]);

export async function request<T = void>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST"
): Promise<T> {
  if (demo) {
    throw new Error("画面確認用データです。サーバーへの送信は無効です。");
  }
  const response = await fetch(`/v1/${path}`, {
    method,
    headers: {
      "X-Yomu": "1",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(requestTimeout.get(path) ?? 45_000),
  });
  await requireSuccess(response, path);
  if (path === "opml" && method === "GET") {
    return (await response.text()) as T;
  }
  const value = await response.text();
  return JSON.parse(value || "null");
}
export async function pair(code: string, name: string) {
  const input = Schema.decodeUnknownSync(pairInput)({
    name: name.trim(),
    code: code.trim(),
    web: true,
  });
  const { deviceId } = Schema.decodeUnknownSync(device)(
    await request("pair", input)
  );
  const local: LocalCopy = { deviceId, pending: [], conflicts: [] };
  const db = await database();
  await db.put("library", local, "copy");
  db.close();
  show(local);
  await sync();
}
export async function logout() {
  await request("logout", {});
  await clear();
  window.location.replace("/");
}
function schedule() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    void sync();
  }, 150);
}
export async function enqueue(ops: Op | Op[], resolved?: string) {
  await persistEdits(ops, resolved);
}
export async function persistEdits(ops: Op | Op[], resolved?: string) {
  const list = Array.isArray(ops) ? ops : [ops];
  if (demo && state.library) {
    update({ library: optimistic(state.library, list) });
    return true;
  }
  try {
    await mutate((local) => ({
      ...local,
      pending: [...local.pending, ...list],
      conflicts: local.conflicts.filter((row) => row.id !== resolved),
    }));
    if (list.length) {
      schedule();
    }
    return true;
  } catch {
    update({
      error: "端末に変更を保存できませんでした。空き容量を確認してください。",
    });
    return false;
  }
}
// An idle poll can skip the second database read, the full-library write
// and the broadcast. Uploads, resets and tab races still use a transaction.
function isIdlePoll(local: LocalCopy, delta: Snapshot) {
  return (
    !local.pending.length &&
    !state.pending &&
    !state.conflicts.length &&
    !local.conflicts.length &&
    local.deviceId === state.deviceId &&
    unchanged(local.snapshot, delta) &&
    unchanged(state.library, delta)
  );
}
function checkPage(delta: Snapshot, cursor: number, page: number) {
  const previous = page === 0 && delta.reset ? 0 : cursor;
  if (delta.more && (delta.cursor <= previous || page >= 63)) {
    throw new Error("同期の続きが取得できません");
  }
}
async function flush() {
  const local = await localCopy();
  if (!local || state.status !== "paired") {
    return;
  }
  const client = syncClient(request);
  const batch = local.pending.slice(0, client.limit);
  const sent = new Set(batch.map((row) => row.id));
  const { conflicts } = batch.length
    ? await client.upload(batch)
    : { conflicts: [] };
  const pull = async (cursor: number, page: number): Promise<void> => {
    const delta = await client.changes(cursor);
    if (state.deviceId !== local.deviceId) {
      return;
    }
    checkPage(delta, cursor, page);
    if (page === 0 && isIdlePoll(local, delta)) {
      if (state.offline || state.error) {
        update({ error: "", offline: false });
      }
      return;
    }
    await mutate((current) => {
      const next = commitPage(current, delta, sent, conflicts);
      if (!delta.more && next.pending.length) {
        repeat = true;
      }
      return next;
    }, local.deviceId);
    if (delta.more) {
      await pull(delta.cursor, page + 1);
      return;
    }
    update({ error: "", offline: false });
  };
  await pull(local.snapshot?.cursor ?? 0, 0);
}
async function synchronizeTabs() {
  await (navigator.locks
    ? navigator.locks.request("yomu-sync", flush)
    : flush());
}
export async function sync() {
  if (demo || state.status !== "paired") {
    return;
  }
  if (busy) {
    repeat = true;
    return;
  }
  if (!navigator.onLine) {
    update({ offline: true });
    return;
  }
  busy = true;
  try {
    await synchronizeTabs();
  } catch (error) {
    if (state.status === "paired") {
      update({ offline: true, error: errorText(error) });
    }
  } finally {
    busy = false;
    if (repeat) {
      repeat = false;
      schedule();
    }
  }
}
async function start() {
  try {
    if (
      import.meta.env.DEV &&
      new URLSearchParams(location.search).has("data")
    ) {
      demo = true;
      const { fixture } = await import("../testing/fixture");
      show({
        deviceId: "demo",
        pending: [],
        conflicts: [],
        snapshot: fixture(
          new URLSearchParams(location.search).get("data") ?? "demo"
        ),
      });
      return;
    }
    const local = await localCopy();
    if (!local) {
      update({ ...empty, status: "login" });
      return;
    }
    if (!navigator.onLine) {
      show(local);
      update({ offline: true });
      return;
    }
    update({ status: "paired", deviceId: local.deviceId });
    await sync();
    if (!state.library && state.status === "paired" && state.offline) {
      show(local);
    }
  } catch {
    update({ error: "ブラウザーのストレージを利用できません。" });
  }
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useSession() {
  const session = useSyncExternalStore(
    subscribe,
    () => state,
    () => empty
  );
  useEffect(() => {
    void start();
    const offline = () => update({ offline: true });
    const online = () => {
      void sync();
    };
    const interval = window.setInterval(online, 60_000);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register("/offline.js")
        .then(() => navigator.serviceWorker.ready)
        .then((registration) =>
          registration.active?.postMessage(
            performance.getEntriesByType("resource").map((entry) => entry.name)
          )
        )
        .catch(() =>
          update({ error: "オフライン起動を有効にできませんでした。" })
        );
    }
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, []);
  return session;
}
