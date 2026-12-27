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
