import type { Op } from "../src/lib/library";
// Imported in place of the app session only by the Storybook Vite build.
// Stories never open IndexedDB, subscribe to another tab, or contact the API.
import type { sessionFor } from "./preview-ai";

type Listener = (ops: Op[]) => void;
const listeners = new Set<Listener>();

export function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function enqueue(ops: Op | Op[]) {
  const list = Array.isArray(ops) ? ops : [ops];
  for (const listener of listeners) {
    listener(list);
  }
  return Promise.resolve();
}

export function sync() {
  return Promise.resolve();
}

type Endpoint = ReturnType<typeof sessionFor>;
let endpoint: Endpoint | undefined;
export function install(handler: Endpoint) {
  endpoint = handler;
  return () => {
    if (endpoint === handler) {
      endpoint = undefined;
    }
  };
}
export function request(path: string, body: Parameters<Endpoint>[1]) {
  if (!endpoint) {
    return Promise.reject(new Error("この操作はアプリで利用できます。"));
  }
  return Promise.resolve(endpoint(path, body));
}

export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "操作を完了できませんでした。";
}

export async function persistEdits(ops: Op | Op[]) {
  await enqueue(ops);
  return true;
}
