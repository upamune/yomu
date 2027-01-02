import {
  collections,
  pagination,
  inScope as visible,
  listReading,
  readingArticle,
} from "./reading.ts";
import type { Source } from "../../packages/contracts/api.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Identity } from "../host/auth.ts";
import type { Collector } from "../host/collector.ts";
import { apply, schedulePatch } from "../host/library.ts";
import { need, Store } from "../host/store.ts";
import { proposeFeedback, proposeSchedule } from "../ai/proposals.ts";
const id = z.string().min(1).max(150);
const version = z.int().positive();
const query = { query: z.string().max(500) };
const tools = {
  search_articles: ["articles", query],
  get_article: ["articles", { id, revision: version.optional() }],
  get_issue: ["articles", { id }],
  discover_feed: ["subscribe", { url: z.string().max(4096) }],
  subscribe: [
    "subscribe",
    { url: z.string().max(4096), folder: z.string().max(200).optional() },
  ],
  set_read: ["write", { id, operationId: id, version, value: z.boolean() }],
  save_article: ["write", { id, operationId: id, version, value: z.boolean() }],
  explain_pick: ["articles", { id }],
  propose_feedback: ["propose", { id, value: z.enum(["more", "less"]) }],
  propose_schedule: ["propose", schedulePatch.shape],
} as const;
const counts = new Map<string, { at: number; n: number }>();
export function mcpServer(db: Store, user: Identity, collector: Collector) {
  const server = new McpServer({ name: "yomu", version: "1.0.0" });
  const inScope = (s: Source) => visible(user, s);
  const article = (id: string, revision?: number) =>
    readingArticle(db, user, { id, revision });
  if (user.scopes.includes("articles"))
    for (const collection of collections) {
      if (
        collection === "conversations" &&
        (user.folder !== null || !user.scopes.includes("conversations"))
      )
        continue;
      server.registerTool(
        "list_" + collection,
        {
          inputSchema: pagination,
          description:
            "Read " +
            collection +
            " in change order. since is Unix milliseconds. Pass cursor for the next page or a later sync. Only list_changes includes removals.",
          annotations: { readOnlyHint: true },
        },
        async (args) => {
          try {
            const page = listReading(db, user, { ...args, collection });
            return {
              content: [{ type: "text" as const, text: JSON.stringify(page) }],
            };
          } catch {
            return {
              content: [
                {
                  type: "text" as const,
                  text: "取得できません。権限とカーソルを確認してください",
                },
              ],
              isError: true,
            };
          }
        },
      );
    }
  function search(q: string) {
    return db
      .find(q, user.folder ?? undefined, {
        allowSource: inScope,
        limit: 100,
      })
      .map(({ memos, ...article }) => article);
  }
  for (const [name, [scope, shape]] of Object.entries(tools)) {
    if (!user.scopes.includes(scope)) continue;
    if (name === "propose_feedback" && !user.scopes.includes("articles"))
      continue;
    const schema = z.strictObject(shape);
    server.registerTool(
      name,
      { inputSchema: schema, description: "yomu " + name },
      async (args: Record<string, unknown>) => {
        try {
          const p: any = schema.parse(args);
          const run = async () => {
            switch (name) {
              case "search_articles":
                return search(p.query);
              case "get_article":
                return article(p.id, p.revision);
              case "get_issue": {
                const issue = need(db.get("issues", p.id));
                const articles = db.many(
                  "articles",
                  issue.items.map((i) => i.articleId),
                );
                const sources = db.many(
                  "sources",
                  Array.from(articles.values(), (a) => a.sourceId),
                );
                const older = issue.items.filter((i) => {
                  const a = articles.get(i.articleId);
                  return a && a.revision !== i.revision;
                });
                const revisions = new Set(
                  older.length
                    ? db
                        .rows<{ id: string; version: number }>(
                          `SELECT r.id,r.version FROM json_each(?) j
                          JOIN revisions r ON r.id=json_extract(j.value,'$.articleId') AND r.version=json_extract(j.value,'$.revision')`,
                          JSON.stringify(
                            older.map((i) => ({
                              articleId: i.articleId,
                              revision: i.revision,
                            })),
                          ),
                        )
                        .map((r) => r.id + "/" + r.version)
                    : [],
                );
                const items = issue.items.filter((i) => {
                  const a = articles.get(i.articleId);
                  const s = a && sources.get(a.sourceId);
                  if (!a || !s || !inScope(s)) return false;
                  return (
                    a.revision === i.revision ||
                    revisions.has(i.articleId + "/" + i.revision)
                  );
                });
                need(items.length);
                const ids = new Set(items.map((i) => i.articleId));
                const complete =
                  user.folder === null &&
                  items.length === issue.items.length &&
                  issue.topics.length >= 1 &&
                  issue.topics.length <= 5 &&
                  issue.topics.every(
                    (t) =>
                      t.articleIds.length > 0 &&
                      t.articleIds.every((id) => ids.has(id)),
                  );
                return {
                  id: issue.id,
                  at: issue.at,
                  title: complete ? issue.title : "朝のブリーフィング",
                  summary: complete ? issue.summary : "",
                  items,
                  generated: complete ? issue.generated : false,
                  topics: complete ? issue.topics : [],
                };
              }
              case "discover_feed":
              case "subscribe": {
                const usage = counts.get(user.id);
                const quota =
                  usage && db.now() - usage.at < 60000
                    ? usage
                    : { at: db.now(), n: 0 };
                counts.set(user.id, quota);
                need(++quota.n <= 8);
                need(!new URL(p.url).search && user.folder === null);
                if (name === "discover_feed") return collector.discover(p.url);
                const s = await collector.subscribe(p);
                need(!s.blocked);
                return s;
              }
              case "set_read":
              case "save_article": {
                const a = article(p.id);
                const op = {
                  id: p.operationId,
                  target: a.id,
                  field:
                    name === "set_read"
                      ? ("read" as const)
                      : ("saved" as const),
                  value: p.value,
                  base: p.version,
                };
                need(
                  a.version === p.version ||
                    db.one(
                      "SELECT 1 FROM operations WHERE device=? AND id=?",
                      user.id,
                      op.id,
                    ),
                );
                return apply(db, user.id, [op]);
              }
              case "explain_pick": {
                const a = article(p.id);
                return { score: a.score, level: a.level, reason: a.reason };
              }
              case "propose_feedback":
                return proposeFeedback(db, article(p.id).id, p.value);
              case "propose_schedule":
                need(user.folder === null);
                return proposeSchedule(db, p);
            }
          };
          const result = await run();
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result) }],
          };
        } catch {
          return {
            content: [
              {
                type: "text" as const,
                text: "対象がないか、許可されていません",
              },
            ],
            isError: true,
          };
        }
      },
    );
  }
  return server;
}
export async function mcp(
  db: Store,
  user: Identity,
  collector: Collector,
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
) {
  const server = mcpServer(db, user, collector);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
