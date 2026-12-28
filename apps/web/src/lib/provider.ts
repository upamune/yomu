import type { Settings, AIUse } from "./library";

const names = new Map([
  ["chatgpt", "ChatGPT（Codex）"],
  ["claude", "Claude（Claude Code）"],
  ["gemini", "Gemini（Antigravity）"],
  ["ollama", "Ollama"],
  ["ollama-cloud", "Ollama Cloud"],
  ["fireworks", "Fireworks"],
  ["mock", "動作確認用"],
]);

export function providerLabel(id: string) {
  return names.get(id) ?? id;
}

export function profileFor(settings: Settings, usage: AIUse) {
  const { ai } = settings;
  return ai?.profiles.find((p) => p.id === ai.assignments[usage]);
}
export function preferred(settings: Settings, usage: AIUse) {
  const p = profileFor(settings, usage);
  if (p) {
    return settings.providers.includes(p.provider) ? p.provider : "";
  }
  return settings.providers[0] ?? "";
}
export function providerTitle(settings: Settings, usage: AIUse, id: string) {
  const p = profileFor(settings, usage);
  return p?.provider === id
    ? `${providerLabel(id)} · ${p.model}`
    : providerLabel(id);
}
