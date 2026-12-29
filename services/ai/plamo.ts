import { z } from "zod";
import type { Citation } from "../../packages/contracts/api.ts";
import { need, Problem } from "../host/store.ts";
import { plamoModels, plamoTrial, plamoTrialOpen } from "./models.ts";

export class PlamoRateLimit extends Problem {
  readonly delayMs: number;
  constructor(delayMs: number) {
    super("PLaMo 翻訳の利用上限に達しました", 429);
    this.delayMs = delayMs;
  }
}

const translation = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.literal("stop"),
      message: z.object({ content: z.string().trim().min(1).max(16000) }),
    }),
  ]),
});

// One paragraph per call preserves highlight anchors without asking a
// translation-only model to emit JSON or interpreting delimiters in prose.
export async function translatePlamo(
  model: string,
  refs: Citation[],
  reserve: () => void,
) {
  need(plamoModels.includes(model) && refs.length === 1);
  const [ref] = refs;
  const key = need(process.env.PLAMO_API_KEY);
  if (model === plamoTrial) {
    need(
      plamoTrialOpen(),
      "PLaMo 翻訳の無料期間が終了しました。翻訳プロファイルを変更してください",
      403,
    );
  } else {
    reserve();
  }
  const res = await fetch(
    "https://api.platform.preferredai.jp/v1/chat/completions",
    {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      signal: AbortSignal.timeout(40000),
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: ref.quote }],
        chat_template_kwargs: { target_lang: "ja" },
        stream: false,
      }),
    },
  );
  if (res.status === 429 && model === plamoTrial) {
    await res.body?.cancel();
    const seconds = res.headers.get("retry-after");
    if (seconds && /^\d{1,5}$/.test(seconds))
      throw new PlamoRateLimit(Math.max(1, Number(seconds)) * 1000);
  }
  need(res.ok, "PLaMo 翻訳を利用できません", 503);
  const result = translation.safeParse(await res.json());
  if (!result.success) throw new Error("PLaMo の翻訳が完了しませんでした");
  return JSON.stringify({
    [ref.paragraph]: result.data.choices[0].message.content,
  });
}
