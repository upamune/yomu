/** Only the Mac chooses the executable and model. The server supplies data. */
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { need } from "../host/store.ts";
import { localCompletion } from "./ollama.ts";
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
  const secret = need(process.env.YOMU_BRIDGE_TOKEN);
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
  while (true) {
    try {
      const job = z
        .object({
          id: z.string(),
          purpose: z.string(),
          paragraphs: z.array(z.int().nonnegative()).max(2000),
          prompt: z.object({ system: z.string(), user: z.string() }),
        })
        .partial()
        .parse(await send("claim", {}));
      if (job.prompt && job.id && job.purpose && job.paragraphs)
        await send("finish", {
          id: job.id,
          response:
            provider === "ollama"
              ? await localCompletion(
                  model,
                  job.prompt,
                  job.purpose,
                  job.paragraphs,
                )
              : await subscriptionCompletion(
                  provider,
                  job.prompt,
                  job.purpose,
                  job.paragraphs,
                ),
        });
    } catch {
      console.error("接続を確認してください。別のモデルには転送しません。");
    }
    await sleep(2500);
  }
}
await bridge();
