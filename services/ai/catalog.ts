import type { Settings } from "../../packages/contracts/api.ts";
import {
  flash,
  reasoningLevels,
  plamoModels,
  plamoTrial,
  plamoTrialOpen,
} from "./models.ts";
import { enabled, meteredBudget } from "./chat.ts";
import { decisionModels } from "./decision.ts";
import { ollamaModels } from "./ollama.ts";
import { validateModel } from "./profiles.ts";
import { executable } from "./subscription.ts";
import type { Store } from "../host/store.ts";
import { vampConfig, vampModels, vampVersion } from "./vamp.ts";

// These are suggestions, not an entitlement check. Actual requests still go
// through the normal model and provider checks, including Ollama tag verification.
const suggestions: Record<string, string[]> = {
  chatgpt: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"],
  claude: ["sonnet", "opus", "haiku"],
  gemini: ["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high"],
  plamo: plamoModels,
  mock: ["mock-fast", "mock-long"],
};
function configured(provider: string) {
  const env = process.env;
  switch (provider) {
    case "gemini":
      return [env.YOMU_GEMINI_MODEL];
    case "ollama":
      return [env.YOMU_LOCAL_OLLAMA_MODEL];
    case "ollama-cloud":
      if (executable("ollama-cloud")) return [env.YOMU_OLLAMA_CLOUD_MODEL];
      if (!env.OLLAMA_API_KEY) return [];
      return [...apiModels("OLLAMA"), flash, "glm-5.2"];
    case "fireworks":
      return apiModels("FIREWORKS");
    default:
      return [];
  }
}
function apiModels(prefix: string) {
  return ["", "CHAT_", "TRANSLATE_", "BRIEF_", "EDITION_"].map(
    (s) => process.env[prefix + "_" + s + "MODEL"],
  );
}
function usable(provider: string, model: unknown): model is string {
  if (typeof model !== "string" || decisionModels.includes(model)) return false;
  try {
    validateModel(provider, model);
    if (provider === "plamo")
      return model === plamoTrial ? plamoTrialOpen() : !!meteredBudget();
    return true;
  } catch {
    return false;
  }
}

// Never put a discovery request inside a database transaction. Coalesce simultaneous syncs.
export function modelCatalog(db: Store) {
  const reports = new Map<string, { until: number; models: string[] }>();
  let local:
    Promise<Awaited<ReturnType<typeof ollamaModels>> | undefined> | undefined;
  let refreshAt = 0;
  let vamp:
    | {
        version: string;
        until: number;
        models: Promise<string[] | undefined>;
      }
    | undefined;
  function vampSync(
    config: NonNullable<ReturnType<typeof vampConfig>>,
    verified?: string[],
  ) {
    // Each save creates fresh ciphertext, including for a rotation on the same host.
    const version = vampVersion(db)!;
    if (!verified && vamp?.version === version && Date.now() < vamp.until)
      return vamp.models;
    const entry = {
      version,
      until: Infinity,
      models: Promise.resolve<string[] | undefined>(undefined),
    };
    vamp = entry;
    // Complete only our own entry. An older lookup must not replace a newer catalog.
    entry.models = (
      verified ? Promise.resolve(verified) : vampModels(config)
    ).then(
      (models) => {
        entry.until = Date.now() + 120_000;
        return models;
      },
      () => {
        entry.until = Date.now() + 30_000;
        return undefined;
      },
    );
    return entry.models;
  }
  function report(provider: string, input: unknown) {
    if (!Array.isArray(input) || !["ollama", "ollama-cloud"].includes(provider))
      return;
    const models = input
      .slice(0, 128)
      .filter(
        (id): id is string =>
          usable(provider, id) &&
          (provider !== "ollama-cloud" || /[:-]cloud$/i.test(id)),
      );
    reports.set(provider, { until: Date.now() + 300_000, models });
  }
  async function withModels(
    settings: Settings,
    verified?: string[],
  ): Promise<Settings> {
    const providers = enabled(db);
    const connection = vampConfig(db);
    if (!connection) vamp = undefined;
    const discovered = connection
      ? await vampSync(connection, verified)
      : undefined;
    const direct = new Set<string>();
    if (process.env.YOMU_LOCAL_OLLAMA_MODEL) direct.add("ollama");
    if (executable("ollama-cloud")) direct.add("ollama-cloud");
    if (direct.size && Date.now() >= refreshAt) {
      refreshAt = Date.now() + 120_000;
      local = ollamaModels().catch(() => undefined);
    }
    const tags: Record<string, string[]> | undefined = direct.size
      ? await local
      : undefined;
    const models: Record<string, string[]> = {};
    for (const id of providers) {
      const report = reports.get(id);
      const worker =
        report && report.until > Date.now() ? report.models : undefined;
      const installed =
        id === "vamp" ? discovered : direct.has(id) ? tags?.[id] : worker;
      const previous =
        settings.ai?.profiles
          .filter((p) => p.provider === id)
          .map((p) => p.model) ?? [];
      const candidates = installed ?? [
        ...configured(id),
        ...previous,
        ...(suggestions[id] ?? []),
      ];
      models[id] = [...new Set(candidates.filter((m) => usable(id, m)))].slice(
        0,
        128,
      );
    }
    const thinking = Object.fromEntries(
      (models["ollama-cloud"] ?? []).flatMap((m) => {
        const supported = reasoningLevels("ollama-cloud", m);
        return supported.length ? [[m, [...supported]]] : [];
      }),
    );
    return {
      ...settings,
      providers,
      models,
      reasoningLevels: thinking,
      ...(connection && { vampBaseUrl: connection.baseUrl }),
    };
  }
  return { report, withModels };
}
