import { assignedId } from "../../packages/contracts/ai.ts";
import { z } from "zod";
import type {
  AIConfig,
  AIUse,
  Settings,
} from "../../packages/contracts/api.ts";
import { need } from "../host/store.ts";
import { decisionModels } from "./decision.ts";
import {
  currentModel,
  plamoModels,
  levels,
  reasoningLevels,
} from "./models.ts";
import { subscriptions } from "./subscription.ts";

export const generalProviders = [
  "ollama",
  ...subscriptions,
  "fireworks",
  "vamp",
  "mock",
] as const;
export const providers = [...generalProviders, "plamo"] as const;
const uses = [
  "default",
  "selection",
  "rssSummary",
  "rssTranslation",
  "laterSummary",
  "edition",
  "translation",
  "article",
  "library",
] as const satisfies readonly AIUse[];
const key = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const aiPatch = z.strictObject({
  revision: z.int().nonnegative(),
  profiles: z
    .array(
      z.strictObject({
        id: key,
        name: z.string().trim().min(1).max(60),
        provider: z.enum(providers),
        reasoning: z.enum(levels).optional(),
        model: z.string().trim().min(1).max(160),
      }),
    )
    .max(64),
  assignments: z.partialRecord(z.enum(uses), key),
});

export function validateAI(
  next: z.infer<typeof aiPatch>,
  previous: AIConfig | undefined,
  available: readonly string[],
) {
  need(
    next.revision === (previous?.revision ?? 0),
    "他の端末で AI 設定が変わりました。同期して開き直してください",
    409,
  );
  const byId = new Map(next.profiles.map((p) => [p.id, p]));
  need(byId.size === next.profiles.length);
  need(
    new Set(next.profiles.map((p) => p.name)).size === next.profiles.length,
    "プロファイル名が重複しています",
  );
  for (const p of next.profiles) {
    validateModel(p.provider, p.model);
    if (p.reasoning)
      need(
        reasoningLevels(p.provider, p.model).includes(p.reasoning),
        "このモデルは指定した思考レベルに対応していません",
      );
    if (decisionModels.includes(p.model))
      need(
        p.provider === "ollama-cloud",
        "選別用モデルには Ollama Cloud を選んでください",
      );
    const old = previous?.profiles.find((x) => x.id === p.id);
    need(
      available.includes(p.provider) ||
        (old?.provider === p.provider && old.model === p.model),
      "接続先が利用できません",
      403,
    );
  }
  for (const use of uses) {
    const id = next.assignments[use];
    if (id === undefined) continue;
    const item = need(byId.get(id), "プロファイルが見つかりません");
    need(
      item.provider !== "plamo" ||
        use === "translation" ||
        use === "rssTranslation",
      "PLaMo 翻訳は翻訳専用です",
    );
    need(
      (use === "selection") === decisionModels.includes(item.model),
      "記事の選別には Ollama Cloud の Clef 専用プロファイルを選んでください",
    );
    need(
      available.includes(item.provider) || previous?.assignments[use] === id,
      "接続先が利用できません",
      403,
    );
  }
  return { ...next, revision: next.revision + 1 };
}

// A profile can only choose a model ID. Executables, endpoints and credentials stay on the worker.
export function validateModel(provider: string, model: string) {
  if (provider === "ollama-cloud")
    need(currentModel(model), "DeepSeek Flash は 2026年12月版を選んでください");
  if (provider === "plamo")
    need(plamoModels.includes(model), "PLaMo 翻訳モデルを選んでください");
  const basic = /^[A-Za-z0-9][A-Za-z0-9._+:-]*$/;
  // vamp aliases may contain inner spaces ("DeepSeek V4.1 Flash Latest") but
  // still start and end with a non-space character.
  const alias = /^[A-Za-z0-9](?:[A-Za-z0-9 ._+:-]*[A-Za-z0-9])?$/;
  const partOk = (part: string) =>
    (provider === "vamp" ? alias : basic).test(part);
  const parts = model.split("/");
  need(
    model.length <= 160 &&
      parts.every(partOk) &&
      (parts.length === 1 ||
        provider === "fireworks" ||
        provider === "vamp" ||
        provider === "ollama"),
    "プロバイダーで使えるモデル ID を入力してください",
  );
  if (provider === "ollama")
    need(!/[:\-]cloud($|:)/i.test(model), "ローカルモデルを選んでください");
}

export function profile(settings: Settings, use: AIUse) {
  const ai = settings.ai;
  const id = assignedId(ai, use);
  return id
    ? need(
        ai?.profiles.find((p) => p.id === id),
        "プロファイルが見つかりません",
      )
    : undefined;
}
export function route(settings: Settings, use: AIUse, fallback: string) {
  const p = profile(settings, use);
  return p
    ? { provider: p.provider, model: p.model, reasoning: p.reasoning }
    : { provider: fallback };
}
export function editionRoute(settings: Settings) {
  return route(settings, "edition", process.env.YOMU_EDITION_PROVIDER ?? "");
}
export function savedRoute(settings: Settings) {
  if (settings.later?.provider)
    return route(settings, "laterSummary", settings.later.provider);
}
export function matchingSaved(
  settings: Settings,
  provider: string,
  model?: string,
) {
  const target = savedRoute(settings);
  return target?.provider === provider && target.model === model;
}
export function matchingTranslation(
  settings: Settings,
  provider: string,
  model?: string,
  reasoning = "",
) {
  const target = route(settings, "translation", provider);
  return (
    target.provider === provider &&
    target.model === model &&
    (target.reasoning ?? "") === reasoning
  );
}
export function modelFor(settings: Settings, use: AIUse, provider: string) {
  const assigned = profile(settings, use);
  return assigned?.provider === provider ? assigned.model : undefined;
}
