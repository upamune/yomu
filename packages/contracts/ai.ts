import type { AIConfig, AIUse } from "./api.ts";

// Selection needs a decision model. Edition delivery requires its own opt-in.
export function assignedId(ai: AIConfig | undefined, use: AIUse) {
  const assignments = ai?.assignments;
  if (use === "selection" || use === "edition") return assignments?.[use];
  return assignments?.[use] ?? assignments?.default;
}
