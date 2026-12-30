export type Prompt = { system: string; user: string; episode?: boolean };

const text = { type: "string", minLength: 1 };
function object(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export const agentActions = [
  "answer",
  "overview",
  "search",
  "read",
  "unread",
  "save",
  "unsave",
  "star",
  "unstar",
  "tag",
  "untag",
  "folder",
  "subscribe",
  "later",
  "times",
  "weekdays",
  "learning",
  "days",
  "saveSearch",
  "removeSearch",
  "translationProfile",
] as const;
export const agentScopes = [
  "all",
  "unread",
  "read",
  "saved",
  "starred",
  "podcast",
  "previous",
] as const;

export function responseSchema(
  purpose: string,
  paragraphs: number[],
  episode = false,
) {
  if (purpose === "AGENT")
    return object({
      action: { type: "string", enum: agentActions },
      scope: { type: "string", enum: agentScopes },
      query: { type: "string" },
      value: { type: "string" },
      text: { type: "string" },
    });
  if (purpose === "TRANSLATE")
    return object(Object.fromEntries(paragraphs.map((index) => [index, text])));
  if (purpose === "BRIEF")
    return object({
      ...(episode
        ? {
            chapters: {
              type: "array",
              maxItems: 10,
              items: object({
                paragraph: { type: "integer", enum: paragraphs },
                title: text,
              }),
            },
            guests: { type: "array", maxItems: 8, items: text },
            books: { type: "array", maxItems: 8, items: text },
          }
        : {}),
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
