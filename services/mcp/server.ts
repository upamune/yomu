import type { Source } from "../../packages/contracts/api.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Identity } from "../host/auth.ts";
import type { Collector } from "../host/collector.ts";
import { apply, schedulePatch } from "../host/library.ts";
import { need, normalize, Store } from "../host/store.ts";
import {
  patch,
  propose,
  proposeFeedback,
  proposeSchedule,
} from "../ai/wiki.ts";
const id = z.string().min(1).max(150);
const version = z.int().positive();
const query = { query: z.string().max(500) };
const tools = {
  search_articles: ["articles", query],
  get_article: ["articles", { id, revision: version.optional() }],
  get_issue: ["articles", { id }],
  search_wiki: ["wiki", query],
  get_page: ["wiki", { id }],
  discover_feed: ["subscribe", { url: z.string().max(4096) }],
  subscribe: [
    "subscribe",
    { url: z.string().max(4096), folder: z.string().max(200).optional() },
  ],
  set_read: ["write", { id, operationId: id, version, value: z.boolean() }],
  save_article: ["write", { id, operationId: id, version, value: z.boolean() }],
  explain_pick: ["articles", { id }],
  propose_feedback: ["propose", { id, value: z.enum(["more", "less"]) }],
  preview_issue: ["articles", query],
  propose_schedule: ["propose", schedulePatch.shape],
  propose_wiki_patch: ["propose", patch.shape],
} as const;
const counts = new Map<string, { at: number; n: number }>();
export function mcpServer(db: Store, user: Identity, collector: Collector) {
  const server = new McpServer({ name: "yomu", version: "1.0.0" });
  const inScope = (source: Source) =>
    !source.blocked &&
    source.status !== "停止" &&
    !source.url.includes("…") &&
    (user.folder === null ||
      source.folder === user.folder ||
      source.extraFolders?.includes(user.folder) === true);
  function article(id: string, revision?: number) {
    const a = db.article(id, revision);
    need(inScope(need(db.get("sources", a.sourceId))), "範囲外です", 403);
    delete a.saveNote;
    return a;
  }
  function visibleArticles(ids: string[]) {
    const articles = db.many("articles", ids);
    const sources = db.many(
      "sources",
      Array.from(articles.values(), (a) => a.sourceId),
    );
    return (id: string) => {
      const a = articles.get(id);
      const s = a && sources.get(a.sourceId);
      return s && inScope(s);
    };
  }
  function search(q: string) {
    return db
      .find(q, user.folder ?? undefined, {
        allowSource: inScope,
        limit: 100,
      })
      .map(({ saveNote, ...article }) => article);
  }
  function wiki() {
    need(
      user.scopes.includes("wiki") && user.folder === null,
      "Wiki には専用の範囲指定が必要です",
      403,
    );
    const pages = db.all("pages");
    const visible = visibleArticles(
      pages.flatMap((p) => p.citations.map((c) => c.articleId)),
    );
    return pages.filter((p) => p.citations.every((c) => visible(c.articleId)));
  }
  for (const [name, [scope, shape]] of Object.entries(tools)) {
    if (!user.scopes.includes(scope)) continue;
    if (name === "propose_feedback" && !user.scopes.includes("articles"))
      continue;
    if (name === "propose_wiki_patch" && !user.scopes.includes("wiki"))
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
              case "preview_issue":
                return search(p.query);
              case "get_article":
                return article(p.id, p.revision);
              case "get_issue": {
                const issue = need(db.get("issues", p.id));
                const visible = visibleArticles(
                  issue.items.map((i) => i.articleId),
                );
                const items = issue.items.filter((i) => visible(i.articleId));
                need(items.length);
                return {
                  ...issue,
                  items,
                  title: user.folder === null ? issue.title : "定時便",
                  summary:
                    items.length === issue.items.length && user.folder === null
                      ? issue.summary
                      : "",
                };
              }
              case "search_wiki":
                return wiki().filter((x) =>
                  normalize(x.title + " " + x.markdown).includes(
                    normalize(p.query),
                  ),
                );
              case "get_page":
                return need(wiki().find((x) => x.id === p.id));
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
              case "propose_wiki_patch": {
                const allowed = wiki();
                need(!p.pageId || allowed.some((x) => x.id === p.pageId));
                const existing = db
                  .all("pages")
                  .find((x) => normalize(x.title) === normalize(p.title));
                need(!existing || allowed.some((x) => x.id === existing.id));
                need(!p.citations.length || user.scopes.includes("articles"));
                for (const c of p.citations) article(c.articleId, c.revision);
                return propose(db, p);
              }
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
