/** Workers own the executable, credentials and default model. */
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
          paragraphs: z.array(z.int().nonnegative()).max(2000),
          prompt: z.object({ system: z.string(), user: z.string() }),
        })
        .partial()
        .parse(await send("claim", { models }));
      if (Date.now() >= refreshAt)
        refreshAt = Date.now() + (models ? 120_000 : 30_000);
      if (!connected) console.info("Yomu AI connected:", provider);
      connected = true;
      if (job.model !== undefined) validateModel(provider, job.model);
      if (job.purpose === "DECISION") {
        need(provider === "ollama-cloud" && job.id && job.prompt);
        let response: string;
        try {
          response = await systemOne(job.model, job.prompt!.user);
        } catch {
          response = "{}";
        }
        await send("finish", { id: job.id, response });
      } else if (job.prompt && job.id && job.purpose && job.paragraphs)
        await send("finish", {
          id: job.id,
          response:
            provider === "ollama"
              ? await localCompletion(
                  job.model || model,
                  job.prompt,
                  job.purpose,
                  job.paragraphs,
                )
              : await subscriptionCompletion(
                  provider,
                  job.prompt,
                  job.purpose,
                  job.paragraphs,
                  undefined,
                  job.model,
                ),
        });
    } catch {
      console.error("接続を確認してください。別のモデルには転送しません。");
    }
    await sleep(2500);
  }
}
await bridge();
