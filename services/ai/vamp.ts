import { z } from "zod";
import { type Store, need, Problem } from "../host/store.ts";
import { request } from "../host/net.ts";

// vamp is a remote OpenAI-compatible inference host. The base URL and the
// inference-only key are sealed on the host: profiles carry only a model ID.
// Tests stub this seam instead of reaching the network.
export const vampTransport = { request };

// Setting errors must never echo the endpoint or the credential.
const invalid = () => new Problem("URL と API キーを確認してください", 400);

// Accepts an https origin, optionally ending in /v1 (with or without a
// trailing slash), and stores the canonical origin + "/v1". Ports, userinfo,
// queries, fragments and deeper paths are rejected.
function normalizeBaseUrl(raw: string): string | undefined {
  if (!/^https:\/\/[^/?#@\\\s]+(?:\/v1)?\/?$/i.test(raw)) return undefined;
  const url = URL.parse(raw);
  if (!url || url.port) return undefined;
  return url.origin + "/v1";
}

export const vampInput = z.union([
  z.strictObject({
    baseUrl: z.string().max(2048),
    // The key travels in an HTTP header, so inner whitespace is invalid.
    apiKey: z
      .string()
      .max(4096)
      .regex(/^[\x21-\x7e]+$/),
  }),
  z.strictObject({ disconnect: z.literal(true) }),
]);

// The sealed ciphertext identifies the current connection, so comparing it is
// enough to notice a change made on another device.
export function vampVersion(db: Store): string | undefined {
  return db.one("SELECT value FROM config WHERE key='vamp'")?.value;
}

export function vampConfig(
  db: Store,
): { baseUrl: string; apiKey: string } | undefined {
  const sealed = vampVersion(db);
  return sealed ? JSON.parse(db.open(sealed)) : undefined;
}

// Only string model IDs are read. Every failure - transport, status, parse, or
// shape - becomes the same 502 so no status, body, endpoint, or key leaks.
export async function vampModels(config: {
  baseUrl: string;
  apiKey: string;
}): Promise<string[]> {
  const fail = () =>
    new Problem("vamp のモデル一覧を取得できませんでした", 502);
  try {
    const res = await vampTransport.request(
      config.baseUrl + "/models",
      { Authorization: "Bearer " + config.apiKey },
      undefined,
      undefined,
      3000,
    );
    if (res.status < 200 || res.status >= 300) throw fail();
    const body: unknown = JSON.parse(res.bytes.toString());
    const data =
      body && typeof body === "object" && "data" in body
        ? body.data
        : undefined;
    if (!Array.isArray(data)) throw fail();
    const entries: unknown[] = data;
    return entries.flatMap((entry) => {
      if (!entry || typeof entry !== "object" || !("id" in entry)) return [];
      return typeof entry.id === "string" && entry.id !== config.apiKey
        ? [entry.id]
        : [];
    });
  } catch {
    throw fail();
  }
}

export async function configureVamp(
  db: Store,
  input: unknown,
): Promise<string[] | undefined> {
  const parsed = vampInput.safeParse(input);
  if (!parsed.success) throw invalid();
  if ("disconnect" in parsed.data) {
    db.run("DELETE FROM config WHERE key='vamp'");
    return undefined;
  }
  const baseUrl = normalizeBaseUrl(parsed.data.baseUrl);
  if (!baseUrl) throw invalid();
  const config = { baseUrl, apiKey: parsed.data.apiKey };
  // The version is read before the fetch, and checked again before the write,
  // so a change made on another device is never overwritten by this one.
  const before = vampVersion(db);
  const models = await vampModels(config);
  need(
    vampVersion(db) === before,
    "vamp の設定が別の端末で変更されました。もう一度お試しください。",
    409,
  );
  db.run(
    "REPLACE INTO config VALUES('vamp',?)",
    db.seal(JSON.stringify(config)),
  );
  return models;
}
