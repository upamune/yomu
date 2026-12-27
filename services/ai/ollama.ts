import { z } from "zod";
import { need } from "../host/store.ts";
import { responseSchema, type Prompt } from "./schema.ts";

async function post(path: "show" | "chat", body: unknown) {
  const res = await fetch("http://127.0.0.1:11434/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(path === "show" ? 5000 : 48000),
    body: JSON.stringify(body),
  });
  need(res.ok, "この Mac の Ollama とモデルを確認してください", 503);
  return res.json();
}

// A local Ollama daemon can also proxy hosted models. Do not send it a
// document until we have checked the selected model, including local aliases.
export async function verifyLocalModel(model: string) {
  need(
    !/(:cloud|-cloud)(?:$|:)/i.test(model),
    "ローカルモデルを選んでください",
  );
  const info = await post("show", { model, verbose: false });
  need(
    !info.remote_host &&
      !info.remote_model &&
      info.details?.format === "gguf" &&
      info.capabilities?.includes("completion"),
    "この Mac にダウンロードした文章生成モデルを選んでください",
  );
}

export async function localCompletion(
  model: string,
  prompt: Prompt,
  purpose?: string,
  paragraphs: number[] = [],
) {
  await verifyLocalModel(model);
  const data = await post("chat", {
    model,
    stream: false,
    think: false,
    format: purpose ? responseSchema(purpose, paragraphs) : "json",
    options: {
      temperature: 0,
      num_ctx: 16384,
      num_predict: purpose === "TRANSLATE" ? 6144 : 1400,
    },
    messages: [
      {
        role: "system",
        content:
          purpose === "BRIEF"
            ? prompt.system +
              "数字・単位・時刻は原文どおりに引用し、変換しないでください。時刻の午前・午後や時間帯も明記してください。"
            : prompt.system,
      },
      {
        role: "user",
        content:
          purpose === "CHAT" || purpose === "EDITION" || purpose === "WIKI"
            ? prompt.user +
              "\n回答の text は必ず日本語の文章で書いてください。資料が英語でも日本語で答えてください。"
            : prompt.user,
      },
    ],
  });
  return z
    .object({ message: z.object({ content: z.string().min(1) }) })
    .parse(data).message.content;
}
