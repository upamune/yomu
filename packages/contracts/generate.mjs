import { articleInput, readingInput } from "../../services/mcp/reading.ts";
import { createGenerator } from "ts-json-schema-generator";
import { writeFileSync } from "node:fs";
import { format } from "prettier";
import { z } from "zod";
import { operations, articleOperation, sourceOperation } from "./operations.ts";
import { settingsPatch } from "../../services/host/library.ts";
import { podcastQuery } from "../../services/host/podcast.ts";
import { refreshInput } from "../../services/host/article-refresh.ts";
import { subscription, laterInput } from "../../services/host/collector.ts";
import { translationJobInput } from "../../services/ai/translation-jobs.ts";
import { translationInput } from "../../services/ai/translate.ts";
import { evidenceInput } from "../../services/ai/evidence.ts";
import { agentInput, decisionInput } from "../../services/ai/agent.ts";
import { vampInput } from "../../services/ai/vamp.ts";
import { chatInput } from "../../services/ai/chat.ts";

// Shared sync wire protocol. Keep native persistence and transports independent.
const schema = createGenerator({
  path: "packages/contracts/api.ts",
  skipTypeCheck: true,
  type: "*",
  additionalProperties: true,
}).createSchema("*");
const ref = (name) => ({ $ref: "#/components/schemas/" + name });
const json = (schema) => ({ "application/json": { schema } });
const int = { type: "integer", minimum: 0 };
const string = { type: "string" };
const obj = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
});
const paths = {};
function endpoint(name, method, path, request, response, parameters = []) {
  const op = {
    operationId: name,
    parameters,
    responses: {
      200: { description: "Success", content: json(response) },
      default: {
        description: "Request failed",
        content: json(obj({ error: string })),
      },
    },
  };
  if (request) op.requestBody = { required: true, content: json(request) };
  if (name === "pair") op.security = [];
  (paths["/v1/" + path] ??= {})[method] = op;
}
const input = (s) => {
  const { $schema, ...body } = z.toJSONSchema(s, { io: "input" });
  return body;
};
endpoint(
  "pair",
  "post",
  "pair",
  input(
    z.object({
      name: z.string(),
      code: z.string(),
      web: z.boolean().optional(),
    }),
  ),
  {
    type: "object",
    properties: { token: string, deviceId: string },
    required: ["deviceId"],
  },
);
endpoint("changes", "get", "changes", null, ref("Snapshot"), [
  { in: "query", name: "after", schema: int },
]);
const batch = input(operations);
schema.definitions.ArticleOp = input(articleOperation);
schema.definitions.SourceOp = input(sourceOperation);
schema.definitions.Op = { oneOf: [ref("ArticleOp"), ref("SourceOp")] };
endpoint(
  "upload",
  "post",
  "operations",
  obj({ operations: { ...batch, items: ref("Op") } }),
  obj({ conflicts: { type: "array", items: ref("ArticleOp") } }),
);
endpoint("article", "get", "articles/{id}", null, ref("Article"), [
  { in: "path", name: "id", required: true, schema: string },
  { in: "query", name: "revision", schema: int },
]);
const inline = "media/inline/{revision}/{index}/{id}";
endpoint(
  "inline-photo",
  "get",
  inline,
  null,
  null,
  ["revision", "index", "id"].map((name) => ({
    in: "path",
    name,
    required: true,
    schema: name === "id" ? string : int,
  })),
);
paths["/v1/" + inline].get.responses[200].content = { "image/*": {} };
endpoint(
  "podcastSearch",
  "post",
  "podcast-search",
  input(podcastQuery),
  ref("FeedDiscovery"),
);
endpoint(
  "discover",
  "post",
  "discover",
  input(subscription.pick({ url: true, render: true, fromArticleId: true })),
  ref("FeedDiscovery"),
);
endpoint("subscribe", "post", "subscribe", input(subscription), ref("Source"));
endpoint(
  "article-refresh",
  "post",
  "refreshArticle",
  input(refreshInput),
  ref("Article"),
);
endpoint("later", "post", "later", input(laterInput), ref("Article"));
endpoint(
  "translationJob",
  "post",
  "translation-jobs",
  input(translationJobInput),
  ref("TranslationProgress"),
);
endpoint(
  "translate",
  "post",
  "translate",
  input(translationInput),
  ref("Translation"),
);
endpoint(
  "evidence",
  "post",
  "evidence",
  input(evidenceInput),
  obj({ citations: { type: "array", items: ref("Citation") } }),
);
endpoint("agent", "post", "agent", input(agentInput), ref("Message"));
endpoint("agentDecision", "post", "agent/decision", input(decisionInput), ref("Message"));
endpoint("chat", "post", "chat", input(chatInput), ref("Message"));
endpoint("vamp", "put", "vamp", input(vampInput), ref("Settings"));
endpoint("settings", "put", "settings", input(settingsPatch), ref("Settings"));
endpoint(
  "approve",
  "post",
  "approve",
  obj({ id: string, accept: { type: "boolean" } }),
  obj({}),
);
endpoint("listReading","post","reading",input(readingInput),ref("ReadingPage"));
endpoint("readingArticle","post","reading/article",input(articleInput),ref("Article"));
for (const path of ["reading","reading/article"])
  paths["/v1/"+path].post.security = [{mcp:[]}];
const spec = {
  openapi: "3.1.0",
  info: { title: "yomu sync and reading", version: "1.0.0" },
  paths,
  security: [{ device: [] }, { web: [], csrf: [] }],
  components: {
    securitySchemes: {
      mcp: {type:"http",scheme:"bearer"},
      device: { type: "http", scheme: "bearer" },
      web: { type: "apiKey", in: "cookie", name: "yomu" },
      csrf: { type: "apiKey", in: "header", name: "X-Yomu" },
    },
    schemas: schema.definitions,
  },
};
const raw =
  JSON.stringify(spec, null, 2).replaceAll(
    "#/definitions/",
    "#/components/schemas/",
  ) + "\n";
writeFileSync("packages/contracts/openapi.json", raw);
const endpoints = Object.entries(JSON.parse(raw).paths).flatMap(([url, m]) =>
  Object.entries(m).map(([method, o]) => [
    o.operationId,
    { url: url.slice(4), method, op: o },
  ]),
);
const { changes, upload } = Object.fromEntries(endpoints);
const limit =
  upload.op.requestBody.content["application/json"].schema.properties.operations
    .maxItems;
const cursor = changes.op.parameters[0].name;
const head =
  "// Generated from packages/contracts/openapi.json by bun run generate.\n";
writeFileSync(
  "packages/clients/sync.ts",
  await format(
    head +
      `
import type {Snapshot} from '../contracts/api.ts'
import type {ArticleOp, Op} from '../contracts/operations.ts'
export function syncClient(request:<T>(path:string,body?:unknown,method?:string)=>Promise<T>){
 return {
 limit:${limit},
 changes:(after:number)=>request<Snapshot>("${changes.url}?${cursor}="+after),
 upload:(operations:Op[])=>request<{conflicts:ArticleOp[]}>("${upload.url}",{operations},"${upload.method.toUpperCase()}")
 }
}
`,
    { parser: "typescript" },
  ),
);
writeFileSync(
  "apps/apple/Sources/ReaderKit/SyncClient.swift",
  head +
    `
extension API {
    static let batchLimit = ${limit}

    func changes(after: Int) async throws -> Snapshot {
        try await get("${changes.url}?${cursor}=\\(after)")
    }

    func upload(_ operations: [Change]) async throws -> [Change] {
        struct Reply: Decodable { let conflicts: [Change] }
        let result: Reply = try await post("${upload.url}", ["operations": operations], method: "${upload.method.toUpperCase()}")
        return result.conflicts
    }
}
`,
);
writeFileSync(
  "apps/android/app/src/main/java/app/yomu/SyncClient.kt",
  head +
    `package app.yomu

import kotlinx.serialization.json.*

internal const val BATCH_LIMIT = ${limit}

internal fun Api.upload(ops: List<Op>): List<Op> {
    require(ops.size <= BATCH_LIMIT)
    val result = request("/${upload.url}", json("operations" to wire.encodeToJsonElement(ops)), "${upload.method.toUpperCase()}")
    return wire.decodeFromJsonElement(result.getValue("conflicts"))
}

internal fun Api.changes(after: Long): Snapshot =
    wire.decodeFromString(raw("/${changes.url}?${cursor}=$after"))
`,
);
