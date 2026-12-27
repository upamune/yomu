// Imported in place of the app session only by the Storybook Vite build.
// Stories never open IndexedDB, subscribe to another tab, or contact the API.
import type { Op } from "../src/lib/library";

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

export function request() {
  return Promise.reject(new Error("サンプルではサーバーに接続しません。"));
}

export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "操作を完了できませんでした。";
}
