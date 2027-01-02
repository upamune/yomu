import { useLocalStorage } from "@mantine/hooks";

import { assignedId } from "../../../../packages/contracts/ai";
import type { Settings, AIUse } from "./library";
import { useReader } from "./view";

const names = new Map([
  ["chatgpt", "ChatGPT（Codex）"],
  ["claude", "Claude（Claude Code）"],
  ["gemini", "Gemini（Antigravity）"],
  ["plamo", "PLaMo 翻訳"],
  ["ollama", "Ollama"],
  ["ollama-cloud", "Ollama Cloud"],
  ["fireworks", "Fireworks"],
  ["vamp", "vamp"],
  ["mock", "動作確認用"],
]);

export function generalProviders(settings: Settings) {
  return settings.providers.filter((id) => id !== "plamo");
}
export function providerLabel(id: string) {
  return names.get(id) ?? id;
}

export function profileFor(settings: Settings, usage: AIUse) {
  const { ai } = settings;
  const id = assignedId(ai, usage);
  return ai?.profiles.find((p) => p.id === id);
}
export function useDeviceProvider() {
  const {
    deviceId,
    library: { settings },
  } = useReader();
  const providers = generalProviders(settings);
  const [id, choose] = useLocalStorage({
    key: `aiProvider.${deviceId}`,
    defaultValue: "",
    getInitialValueInEffect: false,
  });
  const provider = id || providers[0] || "";
  return {
    providers,
    provider: providers.includes(provider) ? provider : "",
    choose,
  };
}
export function usePreferred(usage: AIUse) {
  const {
    library: { settings },
  } = useReader();
  const { provider } = useDeviceProvider();
  const p = profileFor(settings, usage);
  if (p) {
    return settings.providers.includes(p.provider) ? p.provider : "";
  }
  return provider;
}
export function providerTitle(settings: Settings, usage: AIUse, id: string) {
  const p = profileFor(settings, usage);
  return p?.provider === id
    ? `${providerLabel(id)} · ${p.model}`
    : providerLabel(id);
}
