export type Prompt = { system: string; user: string };

const text = { type: "string", minLength: 1 };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export function responseSchema(purpose: string, paragraphs: number[]) {
  if (purpose === "TRANSLATE")
    return object(Object.fromEntries(paragraphs.map((index) => [index, text])));
  if (purpose === "BRIEF")
    return object({
      summary: text,
      topics: { type: "array", items: text, minItems: 1, maxItems: 5 },
      questions: { type: "array", items: text, minItems: 2, maxItems: 2 },
    });
  return object({
    text,
    citations: {
      type: "array",
      items: {
        type: "integer",
        minimum: 1,
        maximum: Math.max(1, paragraphs.length),
      },
      maxItems: Math.min(8, paragraphs.length),
    },
  });
}
