import { EventEmitter } from "node:events";
// SQLite owns the work. Notifications only shorten waits in this process.
export const events = new EventEmitter();
export function waitFor(key: string, timeout: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      events.off(key, done);
      resolve();
    };
    const timer = setTimeout(done, timeout);
    events.once(key, done);
  });
}
