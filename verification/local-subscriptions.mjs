// Opt-in only. Uses signed-in CLIs, subscription quota, and a synthetic article.
import { Store } from "../services/host/store.ts";
import { Collector } from "../services/host/collector.ts";
import { configure } from "../services/host/library.ts";
import { prepareNext } from "../services/ai/brief.ts";
import { ask } from "../services/ai/chat.ts";
import { translate } from "../services/ai/translate.ts";
import { subscriptions, executable } from "../services/ai/subscription.ts";

const selected = subscriptions.filter((id) => executable(id));
if (!selected.length) throw Error("Set absolute CLI paths to run this check");
const time = /7\s*[:時]\s*15/;
await Promise.all(
  selected.map(async (provider) => {
    const db = new Store();
    try {
      configure(db, { later: { minimum: 0, provider } });
      const article = await new Collector(db, async (url) => ({
        url,
        status: 200,
        headers: {},
        bytes: Buffer.from(
          "<article><p>The first ferry leaves the harbor at 7:15 in the morning.</p></article>",
        ),
      })).later({ url: "https://example.org/ferry" }, "check");
      const checks = {
        citation: async () => {
          const a = await ask(db, {
            provider,
            articleIds: [article.id],
            question: "始発の時刻を数字で教えてください。",
          });
          return a.citations[0]?.articleId === article.id && time.test(a.text);
        },
        translation: async () => {
          const a = await translate(db, {
            provider,
            articleId: article.id,
            revision: article.revision,
          });
          return (
            a.paragraphs.length === 1 &&
            /[ぁ-ん]/.test(a.paragraphs[0]) &&
            time.test(a.paragraphs[0])
          );
        },
        brief: async () => {
          await prepareNext(db);
          const brief = db.article(article.id).reading?.brief;
          return (
            brief?.status === "ready" &&
            brief.questions.length === 2 &&
            time.test(brief.summary)
          );
        },
      };
      for (const [name, check] of Object.entries(checks)) {
        const ok = await check().catch(() => false);
        console.log(provider, name, ok ? "passed" : "failed");
        if (!ok) process.exitCode = 1;
      }
    } finally {
      db.db.close();
    }
  }),
);
