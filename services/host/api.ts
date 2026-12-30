import { planAgent, decideAgent } from "../ai/agent.ts";
import { searchShows } from "./podcast.ts";
import { profile } from "../ai/profiles.ts";
import { intake } from "./intake.ts";
import { subscriptions } from "../ai/subscription.ts";
import { monitor } from "./retention.ts";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { operations, folderList } from "../../packages/contracts/operations.ts";
import { code, pair, authorize } from "./auth.ts";
import { Store, need, Problem, digest, token } from "./store.ts";
import {
  apply,
  configure,
  metrics,
  rescore,
  sample,
  schedulePatch,
} from "./library.ts";
import { Collector, subscription } from "./collector.ts";
import { parseOPML, opml } from "./parse.ts";
import { followTranslation } from "../ai/translation-jobs.ts";
import { translate } from "../ai/translate.ts";
import { findEvidence } from "../ai/evidence.ts";
import { modelCatalog } from "../ai/catalog.ts";
import {
  ask,
  bridgeJob,
  pollBridge,
  completeJob,
  closeJob,
} from "../ai/chat.ts";
import { approve, audit, exportWiki, propose, undo } from "../ai/wiki.ts";
import { mcp } from "../mcp/server.ts";
import { rss, retry } from "../delivery/jobs.ts";
const id = z.string().min(1).max(150);
const integer = z.coerce.number().int().nonnegative();
const text = z.string().max(500);
const secure = process.env.NODE_ENV === "production";
const origins = () =>
  secure || process.env.YOMU_LOCAL_WEB === "1"
    ? [need(process.env.YOMU_ORIGIN)]
    : [
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://127.0.0.1:4318",
        "http://localhost:4318",
        process.env.YOMU_ORIGIN,
      ].filter(Boolean);
async function read(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    need(size <= 4194304, "入力が大きすぎます", 413);
    chunks.push(part);
  }
  if (!size) return {};
  need(
    req.headers["content-type"]?.includes("application/json"),
    "JSON を指定してください",
    415,
  );
  try {
    return z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(Buffer.concat(chunks).toString()));
  } catch {
    throw new Problem("JSON を確認してください");
  }
}
function output(
  res: ServerResponse,
  body: unknown,
  type = "application/json;charset=utf-8",
) {
  res.setHeader("Content-Type", type);
  res.end(
    typeof body === "string" || Buffer.isBuffer(body)
      ? body
      : JSON.stringify(body ?? {}),
  );
}
function browser(req: IncomingMessage) {
  need(
    req.headers.origin &&
      origins().includes(req.headers.origin) &&
      req.headers["x-yomu"] === "1",
    "送信元を確認できません",
    403,
  );
}
export function api(
  db: Store,
  collector = new Collector(db),
  web?: RequestListener,
) {
  const catalog = modelCatalog();
  async function route(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'",
    );
    const url = new URL(req.url!, "http://localhost"),
      path = url.pathname,
      q = url.searchParams;
    const method = req.method!,
      key = method + " " + path;
    if (web) {
      need(
        req.headers.host === new URL(need(process.env.YOMU_ORIGIN)).host,
        "この Mac のアドレスから開いてください",
        403,
      );
    }
    if (req.headers.origin)
      need(
        origins().includes(req.headers.origin),
        "送信元を確認できません",
        403,
      );
    if (key === "GET /health") return output(res, { ok: !!db.one("SELECT 1") });
    if (
      web &&
      (method === "GET" || method === "HEAD") &&
      (path === "/" || path === "/offline.js" || path.startsWith("/assets/"))
    ) {
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      await web(req, res);
      return;
    }
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (path === "/mcp") {
      const user = authorize(db, bearer || "", "mcp");
      if (method !== "POST") {
        res.writeHead(405);
        return res.end();
      }
      return mcp(db, user, collector, req, res, await read(req));
    }
    if (method === "GET" && path.startsWith("/v1/rss/"))
      return output(
        res,
        rss(db, digest(path.slice(8))),
        "application/rss+xml;charset=utf-8",
      );
    const body = method === "GET" ? {} : await read(req);
    if (key === "POST /v1/pair") {
      if (body.web || req.headers.origin) browser(req);
      const data = pair(db, body);
      if (data.web) {
        res.setHeader(
          "Set-Cookie",
          "yomu=" +
            data.token +
            "; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000" +
            (secure ? "; Secure" : ""),
        );
        return output(res, { deviceId: data.deviceId });
      }
      return output(res, { deviceId: data.deviceId, token: data.token });
    }
    if (path.startsWith("/v1/bridge/")) {
      const agent = authorize(db, bearer || "", "bridge");
      const provider = z
        .enum(["ollama", ...subscriptions])
        .parse(body.provider);
      need(
        agent.scopes.includes(provider),
        "この接続先は許可されていません",
        403,
      );
      if (key === "POST /v1/bridge/claim") {
        if (body.models !== undefined) catalog.report(provider, body.models);
        const job =
          body.wait === true
            ? await pollBridge(db, provider, () => !res.destroyed)
            : bridgeJob(db, provider);
        if (!res.destroyed) return output(res, job);
        return;
      }
      need(key === "POST /v1/bridge/finish");
      completeJob(
        db,
        provider,
        id.parse(body.id),
        z.string().max(100000).parse(body.response),
      );
      return output(res, {});
    }
    const cookie = (req.headers.cookie || "").match(
      /(?:^|;\s*)yomu=([^;]+)/,
    )?.[1];
    const user = authorize(
      db,
      bearer || cookie || "",
      bearer ? "device" : "web",
    );
    if (!bearer && method !== "GET") browser(req);
    if (method === "GET" && path.startsWith("/v1/articles/"))
      return output(
        res,
        db.article(path.slice(13), integer.parse(q.get("revision") || 0)),
      );
    const media = /^\/v1\/media\/(article|source)\/([\w-]+)$/.exec(path);
    const inline =
      /^\/v1\/media\/inline\/([1-9]\d{0,8})\/(\d{1,3})\/([\w-]+)$/.exec(path);
    if ((media || inline) && method === "GET") {
      const item =
        inline &&
        db.article(inline[3], Number(inline[1])).inserts?.[Number(inline[2])];
      const src = need(
        item?.kind === "photo"
          ? item.url
          : !media
            ? undefined
            : media[1] === "article"
              ? db.article(media[2]).image
              : db.get("sources", media[2])?.icon,
        "画像がありません",
        404,
      );
      const image = await collector.fetch(src);
      const type = image.headers["content-type"]?.split(";")[0];
      need(
        image.status === 200 &&
          /^image\/(?:png|jpeg|webp|gif|avif|x-icon|vnd.microsoft.icon)$/.test(
            type,
          ),
        "画像がありません",
        404,
      );
      return output(res, image.bytes, type);
    }
    switch (key) {
      case "GET /v1/changes": {
        const data = db.changes(integer.parse(q.get("after") || 0));
        data.settings = await catalog.withModels(data.settings);
        db.run("UPDATE devices SET cursor=? WHERE id=?", data.cursor, user.id);
        return output(res, data);
      }
      case "POST /v1/operations":
        return output(
          res,
          apply(db, user.id, operations.parse(body.operations)),
        );
      case "GET /v1/search":
        return output(res, {
          articles: db.find(
            text.parse(q.get("q") || ""),
            q.get("folder") ?? undefined,
          ),
        });
      case "GET /v1/opml":
        return output(
          res,
          opml(
            db
              .all("sources")
              .filter(
                (s) => !s.single && !s.url.includes("…") && s.status !== "停止",
              ),
          ),
          "text/xml;charset=utf-8",
        );
      case "POST /v1/opml": {
        const entries = parseOPML(z.string().parse(body.xml));
        let count = 0;
        const budget = { remaining: intake.importItems };
        for (const [url, folders] of entries) {
          if (!budget.remaining) break;
          try {
            const src = await collector.subscribe(
              { url, folder: folders[0] },
              budget,
              folders.slice(1),
            );
            const merged = [
              ...new Set([src.folder, ...(src.extraFolders ?? []), ...folders]),
            ].filter(Boolean);
            if (
              merged.length > 1 + (src.extraFolders?.length ?? 0) ||
              (!src.folder && merged.length)
            ) {
              apply(db, user.id, [
                {
                  id: randomUUID(),
                  field: "folder",
                  target: src.id,
                  base: 0,
                  value: folderList.parse(merged),
                },
              ]);
            }
            count++;
          } catch {
            /* A bad feed does not abort other imports. */
          }
        }
        return output(res, { count, failed: entries.size - count });
      }
      case "POST /v1/podcast-search":
        return output(res, await searchShows(body));
      case "POST /v1/discover": {
        const input = subscription.parse(body);
        return output(
          res,
          await collector.discover(
            input.url,
            input.render,
            input.fromArticleId,
          ),
        );
      }
      case "POST /v1/preview":
        return output(res, await collector.preview(body));
      case "POST /v1/subscribe":
        return output(res, await collector.subscribe(body));
      case "POST /v1/article-refresh":
        return output(res, await collector.refreshArticle(body));
      case "POST /v1/later":
        return output(res, await collector.later(body, user.id));
      case "POST /v1/refresh":
        return output(res, await collector.refresh(id.parse(body.id)));
      case "POST /v1/chat/cancel":
        need(db.get("messages", id.parse(body.id))?.pending);
        closeJob(db, id.parse(body.id), "質問を取り消しました");
        break;
      case "POST /v1/translation-jobs":
        return output(
          res,
          await followTranslation(db, body, () =>
            authorize(db, bearer || cookie || "", bearer ? "device" : "web"),
          ),
        );
      case "POST /v1/translate":
        return output(res, await translate(db, body));
      case "POST /v1/evidence":
        return output(res, findEvidence(db, body));
      case "POST /v1/agent":
        return output(res, await planAgent(db, body));
      case "POST /v1/agent/decision":
        return output(res, await decideAgent(db, collector, user.id, body));
      case "POST /v1/chat":
        return output(res, await ask(db, body));
      case "POST /v1/wiki/generate": {
        const page = body.pageId
          ? need(db.get("pages", id.parse(body.pageId)))
          : undefined;
        const title = id.parse(body.title);
        const answer = await ask(
          db,
          {
            ...body,
            provider:
              body.provider ||
              profile(db.settings, "wiki")?.provider ||
              process.env.YOMU_WIKI_PROVIDER,
            question:
              "既存記述と新資料を統合して Markdown 本文を作成。変更前の値と適用期間を残す。題名 " +
              title,
          },
          "WIKI",
        );
        return output(
          res,
          db.atomic(() =>
            propose(db, {
              title,
              pageId: page?.id,
              base: page?.version || 0,
              markdown: answer.text,
              citations: [...(page?.citations || []), ...answer.citations],
            }),
          ),
        );
      }
      case "POST /v1/wiki":
        return output(
          res,
          db.atomic(() => propose(db, body)),
        );
      case "POST /v1/approve":
        return output(
          res,
          approve(db, id.parse(body.id), z.boolean().parse(body.accept)),
        );
      case "POST /v1/undo":
        return output(
          res,
          undo(db, id.parse(body.pageId), integer.parse(body.base)),
        );
      case "GET /v1/wiki/audit":
        return output(res, { pages: audit(db) });
      case "GET /v1/export":
        return output(res, exportWiki(db));
      case "PUT /v1/settings":
        return output(res, await catalog.withModels(configure(db, body)));
      case "POST /v1/history/clear": {
        db.atomic(() => {
          for (const table of ["signals", "evaluations"])
            if (body.articleId)
              db.run(
                "DELETE FROM " + table + " WHERE id=?",
                id.parse(body.articleId),
              );
            else db.run("DELETE FROM " + table);
          rescore(db);
        });
        break;
      }
      case "GET /v1/devices":
        return output(res, {
          devices: db.rows(
            "SELECT id,name,kind FROM devices WHERE expires>?",
            db.now(),
          ),
        });
      case "POST /v1/code":
        return output(res, code(db));
      case "POST /v1/revoke":
        db.run("DELETE FROM devices WHERE id=?", id.parse(body.id));
        break;
      case "POST /v1/logout":
        db.run("DELETE FROM devices WHERE id=?", user.id);
        res.setHeader(
          "Set-Cookie",
          "yomu=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict",
        );
        break;
      case "POST /v1/retry":
        retry(db, id.parse(body.id));
        break;
      case "POST /v1/rss/revoke":
        db.run("DELETE FROM feeds WHERE device=?", user.id);
        break;
      case "POST /v1/rss": {
        const secret = token();
        db.atomic(() => {
          db.run(
            "DELETE FROM feeds WHERE device=? AND query=? AND issues=?",
            user.id,
            text.parse(body.query ?? ""),
            +z.boolean().parse(body.issues ?? false),
          );
          db.run(
            "INSERT INTO feeds VALUES(?,?,?,?)",
            digest(secret),
            user.id,
            text.parse(body.query ?? ""),
            +z.boolean().parse(body.issues ?? false),
          );
        });
        return output(res, { path: "/v1/rss/" + secret });
      }
      case "GET /v1/series":
        return output(res, {
          series: db
            .rows("SELECT id,config FROM series WHERE config IS NOT NULL")
            .map((r) => ({ id: r.id, ...JSON.parse(r.config) })),
        });
      case "POST /v1/series": {
        const config = schedulePatch
          .required()
          .extend({
            query: text.default(""),
            title: id,
            kind: z.enum(["saved", "new"]),
            folder: text.optional(),
          })
          .parse(body);
        const seriesId = randomUUID();
        db.run(
          "INSERT INTO series VALUES(?,(SELECT coalesce(max(seq),0) FROM events),?,?)",
          seriesId,
          db.now(),
          JSON.stringify(config),
        );
        return output(res, { id: seriesId });
      }
      case "POST /v1/series/remove":
        db.run(
          "DELETE FROM series WHERE id=? AND id!='main'",
          id.parse(body.id),
        );
        break;
      case "GET /v1/metrics":
        return output(res, metrics(db));
      case "GET /v1/sample":
        return output(res, sample(db));
      case "POST /v1/rate":
        db.atomic(() => {
          const target = id.parse(body.id);
          need(
            db.run(
              "UPDATE evaluations SET wanted=? WHERE id=? AND wanted IS NULL",
              +z.boolean().parse(body.wanted),
              id.parse(body.id),
            ).changes,
          );
          apply(db, user.id, [
            {
              id: randomUUID(),
              base: db.article(target).version,
              field: "feedback",
              target,
              value: body.wanted ? "more" : "less",
            },
          ]);
        });
        break;
      case "GET /v1/monitor":
        return output(res, monitor(db));
      default:
        throw new Problem("見つかりません", 404);
    }
    output(res, {});
  }
  return createServer(
    (req, res) =>
      void route(req, res).catch((e) => {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        res.statusCode =
          e instanceof Problem
            ? e.status
            : e instanceof z.ZodError || e instanceof TypeError
              ? 400
              : 502;
        output(res, {
          error:
            e instanceof Problem
              ? e.message
              : res.statusCode === 400
                ? "入力を確認してください"
                : "処理できませんでした。接続と設定をご確認ください",
        });
      }),
  );
}
