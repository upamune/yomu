import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "chibitempo";
import type { Store } from "../host/store.ts";
import { aiWorkflows } from "./workflows.ts";

// Private per-host server, without the host's environment or a published port.
// Its history is disposable. The durable intent, fences and encrypted results
// live in the same backed-up database as the reader's current permissions.
export async function tempo(path: string) {
  // Scope history to the storage schema. bsqlite cannot open pre-1002 files.
  const filename = join(
    realpathSync(dirname(path)),
    basename(path) + ".tempo-1002",
  );
  const socket = createServer();
  const port = await new Promise<number>((accept, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const a = socket.address();
      if (a && typeof a !== "string") socket.close(() => accept(a.port));
    });
  });
  const address = "127.0.0.1:" + port;
  const token = randomBytes(32).toString("hex");
  const baseUrl = "http://" + address;
  const client = new Client({ baseUrl, token, retryUnavailableFor: "5s" });
  let stopping = false;
  let child: ReturnType<typeof spawn> | undefined;
  const launch = () => {
    if (stopping) return;
    const proc = spawn(
      resolve(".local/chibitempo"),
      [
        "serve",
        "--db",
        filename,
        "--listen",
        address,
        "--no-ui",
        "--retention",
        "1d",
        "--max-connections",
        "16",
      ],
      { env: { CHIBITEMPO_AUTH_TOKEN: token }, stdio: "ignore" },
    );
    child = proc;
    proc.on("error", () => {});
    proc.once("close", () => {
      if (stopping) return;
      console.error("AI workflow server unavailable; restarting");
      setTimeout(launch, 3000).unref();
    });
  };
  launch();
  const stop = () => {
    stopping = true;
    child?.kill();
  };
  // Do not start lease polling until the listener is ready. On a longer
  // outage the dispatcher preserves the slot and retries the same start.
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(baseUrl + "/readyz", {
        signal: AbortSignal.timeout(200),
        redirect: "error",
      });
      await r.body?.cancel();
      if (r.ok) break;
    } catch {
      /* still starting */
    }
    await sleep(50);
  }
  return { client, stop };
}

export async function startAutomation(db: Store) {
  const local = await tempo(process.env.YOMU_DB || ".local/yomu.sqlite");
  process.once("exit", local.stop);
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      local.stop();
      process.exit(0);
    });
  const initial = aiWorkflows(db, local.client);
  const run = async () => {
    let { worker } = initial;
    while (true) {
      try {
        await worker.run();
      } catch {
        console.error("AI workflow worker unavailable");
      }
      await sleep(3000);
      worker = aiWorkflows(db, local.client).worker;
    }
  };
  void run();
  return initial.dispatch;
}
