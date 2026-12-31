import { pruneTranslations } from "../ai/translation-jobs.ts";
import { startAutomation } from "../ai/runtime.ts";
import { editionRoute } from "../ai/profiles.ts";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { api } from "./api.ts";
import { indexCopies } from "./stories.ts";
import { openStore, need } from "./store.ts";
import { Collector } from "./collector.ts";
import { egress } from "./render.ts";
import { claim, finish, recover, drain } from "../delivery/jobs.ts";
import { rescore } from "./library.ts";
import { ask, closeJob, recoverResearch } from "../ai/chat.ts";
import { recoverBriefs } from "../ai/brief.ts";
import { Captures, expireBodies } from "./retention.ts";
const local = process.env.YOMU_LOCAL_WEB === "1";
if (local) {
  need(
    process.env.NODE_ENV === "local" &&
      process.env.YOMU_BIND === "127.0.0.1" &&
      process.env.PORT === "43189" &&
      process.env.YOMU_ORIGIN === "http://127.0.0.1:43189",
  );
}
const web = local
  ? (await import(pathToFileURL(resolve("web/server/index.mjs")).href))
      .middleware
  : undefined;
const db = openStore();
indexCopies(db);
if (local && !db.one("SELECT 1 FROM config WHERE key='settings'")) {
  db.settings = {
    ...db.settings,
    later: {
      minimum: 80,
      provider: process.env.YOMU_LOCAL_OLLAMA_MODEL ? "ollama" : "",
    },
  };
}
const collector = new Collector(db);
collector.captures = new Captures(db);
recover(db);
recoverBriefs(db);
recoverResearch(db);
collector.recoverPages();
if (process.env.NODE_ENV === "production") {
  need(process.env.YOMU_ORIGIN?.startsWith("https://"));
  egress();
}
const server = api(db, collector, web);
server.listen(
  Number(process.env.PORT || 4318),
  process.env.YOMU_BIND || "127.0.0.1",
);
async function loop(name: string, period: number, job: () => Promise<void>) {
  while (true) {
    try {
      await job();
    } catch {
      console.error(name + " failed");
    }
    await sleep(period);
  }
}
void loop("speech", 3000, async () => {
  await collector.transcribeNext();
});
void loop("expand", 1000, async () => {
  await collector.expandNext();
});
const dispatch = await startAutomation(db);
void loop("translation", 500, async () => {
  while (await dispatch("translation")) {}
});
void loop("selection", 1500, async () => {
  await dispatch("selection");
});
void loop("brief", 2500, async () => {
  await dispatch("prepare");
});
void loop("collect", 5000, async () => {
  const poll = db.one(
    "SELECT id FROM polls WHERE due<=? AND lease<=? ORDER BY due LIMIT 1",
    db.now(),
    db.now(),
  );
  if (poll) await collector.refresh(poll.id);
});
void loop("edition", 15000, async () => {
  for (const row of db.rows("SELECT id FROM series")) {
    const job = claim(db, row.id);
    if (!job) continue;
    let summary = "";
    const { provider } = editionRoute(db.settings);
    if (provider && job.batch.items.length) {
      try {
        const first = job.batch.items.slice(0, 5);
        const current = db.many(
          "articles",
          first.map((i) => i.articleId),
        );
        if (
          first.every((i) => current.get(i.articleId)?.revision === i.revision)
        )
          summary = (
            await ask(
              db,
              {
                articleIds: first.map((i) => i.articleId),
                question: "目次の冒頭に掲載する短い要約を作成してください",
                provider,
              },
              "EDITION",
            )
          ).text;
      } catch {
        /* Publish the fixed table of contents without AI. */
      }
    }
    finish(db, job, summary);
  }
});
void loop("delivery", 2000, async () => {
  await drain(db);
});
void loop("interest", 3600000, async () =>
  db.atomic(() => {
    rescore(db);
    for (const job of db.rows(
      "SELECT id FROM ai_jobs WHERE expires<=?",
      db.now(),
    ))
      closeJob(
        db,
        job.id,
        "回答の期限が切れました。もう一度質問してください。",
      );
    db.run("DELETE FROM devices WHERE expires<=?", db.now());
  }),
);

void loop("retention", 3600000, async () => {
  pruneTranslations(db);
  while (expireBodies(db) === 500) await sleep(500);
  collector.captures?.trim();
});
