import {
  cloudFlash,
  currentModel,
  flash,
  think,
  type Reasoning,
} from "./models.ts";
import { z } from "zod";
import { need } from "../host/store.ts";
import { responseSchema, type Prompt } from "./schema.ts";

export const ollamaOrigin = "http://127.0.0.1:11434";

async function post(path: "show" | "chat", body: unknown) {
  const res = await fetch(ollamaOrigin + "/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(path === "show" ? 5000 : 48000),
    body: JSON.stringify(body),
  });
  need(res.ok, "Ollama とモデルを確認してください", 503);
  return res.json();
}

interface Tag {
  name: string;
  remote_model?: string;
  remote_host?: string;
  capabilities?: string[];
}
async function ollamaTags(timeout = 5000): Promise<Tag[]> {
  const res = await fetch(ollamaOrigin + "/api/tags", {
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  need(res.ok, "Ollama のモデル一覧を確認できません", 503);
  const data = await res.json();
  return Array.isArray(data.models) ? data.models : [];
}
function cloudText(tag: Tag) {
  return (
    tag.remote_model &&
    /^https:\/\/ollama\.com(?::443)?\/?$/.test(tag.remote_host ?? "") &&
    Array.isArray(tag.capabilities) &&
    tag.capabilities.includes("completion") &&
    currentModel(tag.name) &&
    currentModel(tag.remote_model) &&
    (tag.name === cloudFlash
      ? tag.remote_model === flash
      : !tag.capabilities.includes("vision") && tag.remote_model !== flash) &&
    !tag.capabilities.includes("audio")
  );
}
export async function ollamaModels() {
  const tags = await ollamaTags(1200);
  return {
    "ollama-cloud": tags
      .filter((t) => cloudText(t) && /[:-]cloud$/i.test(t.name))
      .map((t) => t.name),
    ollama: tags
      .filter(
        (t) =>
          !t.remote_host &&
          !t.remote_model &&
          (!t.capabilities || t.capabilities.includes("completion")),
      )
      .map((t) => t.name),
  };
}

// /api/show can omit the remote host. Check the installed tag on the same
// daemon used by the CLI, without giving it the article or pulling a model.
export async function verifyCloudModel(model: string) {
  need(
    /^[a-z0-9][a-z0-9._:-]*[:-]cloud$/i.test(model),
    "Cloud モデルを指定してください",
  );
  const tag = (await ollamaTags()).find((item) => item.name === model);
  need(
    tag && cloudText(tag),
    "Ollama Cloud のテキスト専用モデルを登録してください",
    503,
  );
}

// Use the signed-in daemon directly. The multimodal CLI can interpret
// filenames embedded in untrusted article text as image attachments.
export async function cloudCompletion(
  model: string,
  content: string,
  reasoning?: Reasoning,
) {
  const data = await post("chat", {
    model,
    stream: false,
    think: think(reasoning),
    messages: [{ role: "user", content }],
  });
  return z
    .object({ message: z.object({ content: z.string().min(1) }) })
    .parse(data).message.content;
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
    "ローカルにダウンロードした文章生成モデルを選んでください",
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
    format:
      purpose && purpose !== "EDITION"
        ? responseSchema(purpose, paragraphs, prompt)
        : "json",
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
          purpose === "CHAT" || purpose === "WEB_CHAT"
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
