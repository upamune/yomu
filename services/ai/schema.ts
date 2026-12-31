export type Prompt = {
  system: string;
  user: string;
  episode?: boolean;
  web?: boolean;
};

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
  "web_search",
  "fetch_url",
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
export function availableActions(web: boolean) {
  return web
    ? agentActions
    : agentActions.filter(
        (action) => action !== "web_search" && action !== "fetch_url",
      );
}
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
  prompt?: Prompt,
) {
  if (purpose === "AGENT")
    return object({
      action: { type: "string", enum: availableActions(prompt?.web !== false) },
      scope: { type: "string", enum: agentScopes },
      query: { type: "string" },
      value: { type: "string" },
      text: { type: "string" },
    });
  if (purpose === "TRANSLATE")
    return object(Object.fromEntries(paragraphs.map((index) => [index, text])));
  if (purpose === "BRIEF")
    return object({
      ...(prompt?.episode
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
  const count: number =
    purpose === "WEB_CHAT" && prompt
      ? JSON.parse(prompt.user).documents.length
      : paragraphs.length;
  return object({
    ...(purpose === "CHAT" && prompt?.web !== false
      ? {
          tool: { type: "string", enum: ["answer", "web_search", "fetch_url"] },
          query: { type: "string" },
          text: { type: "string" },
        }
      : { text }),
    citations: {
      type: "array",
      items: {
        type: "integer",
        minimum: 1,
        maximum: Math.max(1, count),
      },
      maxItems: Math.min(8, count),
    },
  });
}
