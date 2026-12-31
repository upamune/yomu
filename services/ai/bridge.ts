/** Workers own the executable, credentials and default model. */
import { webSearch } from "./web-tools.ts";
import { levels } from "./models.ts";
import { systemOne } from "./decision.ts";
import { validateModel } from "./profiles.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { need } from "../host/store.ts";
import { localCompletion, ollamaModels } from "./ollama.ts";
import {
  subscriptions,
  subscriptionCompletion,
  executable,
} from "./subscription.ts";

const provider = z.enum(["ollama", ...subscriptions]).parse(process.argv[2]);
const model = process.argv[3];
if (provider === "ollama") need(model, "Ollama のモデルを指定してください");
else need(executable(provider), "公式 CLI の絶対パスを設定してください");
async function bridge() {
  const origin = new URL(need(process.env.YOMU_ORIGIN));
  need(origin.protocol === "https:" || origin.hostname === "127.0.0.1");
  const credentials = process.env.CREDENTIALS_DIRECTORY;
  const secret = credentials
    ? z
        .object({ token: z.string().min(1) })
        .parse(
          JSON.parse(readFileSync(join(credentials, "bridge.json"), "utf8")),
        ).token
    : need(process.env.YOMU_BRIDGE_TOKEN);
  async function send(action: string, body: object) {
    const r = await fetch(new URL("/v1/bridge/" + action, origin), {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + secret,
      },
      body: JSON.stringify({ provider, ...body }),
      signal: AbortSignal.timeout(12000),
    });
    need(r.ok);
    return r.json();
  }
  const running = new Set<Promise<void>>();
  let connected = false;
  let refreshAt = 0;
  while (true) {
    try {
      let models: string[] | undefined;
      if (
        (provider === "ollama" || provider === "ollama-cloud") &&
        Date.now() >= refreshAt
      ) {
        // The host cannot see tags in a worker's private Ollama daemon.
        models = await ollamaModels()
          .then((tags) => tags[provider].slice(0, 128))
          .catch(() => undefined);
      }
      const job = z
        .object({
          id: z.string(),
          purpose: z.string(),
          model: z.string().optional(),
          reasoning: z.enum(levels).optional(),
          paragraphs: z.array(z.int().nonnegative()).max(2000),
          prompt: z.object({ system: z.string(), user: z.string() }),
        })
        .partial()
        .parse(await send("claim", { models, wait: true }));
      if (Date.now() >= refreshAt)
        refreshAt = Date.now() + (models ? 120_000 : 30_000);
      if (!connected) console.info("Yomu AI connected:", provider);
      connected = true;
      const {
        id,
        model: requested,
        prompt,
        paragraphs,
        purpose,
        reasoning,
      } = job;
      if (!id || !prompt || !purpose || !paragraphs) continue;
      const handle = async () => {
        let response = "{}";
        try {
          if (requested !== undefined) validateModel(provider, requested);
          if (purpose === "WEB_SEARCH") {
            need(provider === "ollama-cloud");
            response = await webSearch(prompt.user);
          } else if (purpose === "DECISION") {
            need(provider === "ollama-cloud");
            response = await systemOne(requested, prompt.user);
          } else if (provider === "ollama") {
            response = await localCompletion(
              requested || model,
              prompt,
              purpose,
              paragraphs,
            );
          } else {
            response = await subscriptionCompletion(
              provider,
              prompt,
              purpose,
              paragraphs,
              undefined,
              requested,
              reasoning,
            );
          }
        } catch {
          console.error("AI の応答を取得できませんでした");
        }
        await send("finish", { id, response });
      };
      if (purpose === "TRANSLATE" && provider !== "ollama") {
        const task = handle()
          .catch(() => console.error("翻訳結果の送信に失敗しました"))
          .finally(() => running.delete(task));
        running.add(task);
        if (running.size >= 3) await Promise.race(running);
      } else await handle();
    } catch {
      console.error("接続を確認してください。別のモデルには転送しません。");
      await sleep(2500);
    }
  }
}
await bridge();
