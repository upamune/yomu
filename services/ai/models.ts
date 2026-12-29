import type { AIProfile } from "../../packages/contracts/api.ts";

export const flash = "deepseek-v4.1-flash:1214";
export const cloudFlash = flash + "-cloud";
export const plamoModels = ["plamo-3.0-translate", "plamo-3.0-translate-trial"];
export const levels = ["none", "low", "high", "max"] as const;
export type Reasoning = NonNullable<AIProfile["reasoning"]>;

export function isFlash(model: string) {
  return model === flash || model === cloudFlash;
}
export function currentModel(model: string) {
  return (
    !/^deepseek-v4(?:\.\d+)?-flash(?:$|[:-])/i.test(model) || isFlash(model)
  );
}
export function reasoningLevels(
  provider: string,
  model: string,
): readonly Reasoning[] {
  if (provider !== "ollama-cloud") return [];
  if (isFlash(model)) return levels;
  if (/^glm-5\.2(:cloud)?$/.test(model)) return ["none", "high", "max"];
  return [];
}
export function think(reasoning?: Reasoning) {
  return reasoning === "none" ? false : reasoning;
}
