import { z } from "zod";
import type { Citation } from "../../packages/contracts/api.ts";
import { need } from "../host/store.ts";
import { plamoModels } from "./models.ts";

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
  reserve();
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
  need(res.ok, "PLaMo 翻訳を利用できません", 503);
  const result = translation.safeParse(await res.json());
  if (!result.success) throw new Error("PLaMo の翻訳が完了しませんでした");
  return JSON.stringify({
    [ref.paragraph]: result.data.choices[0].message.content,
  });
}
