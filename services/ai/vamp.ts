import { readFileSync } from "node:fs";
import { need, Problem } from "../host/store.ts";

// vamp is a remote OpenAI-compatible inference host. The base URL and the
// inference-only key stay on the host: profiles carry nothing but a model ID.
function base() {
  const raw = process.env.VAMP_BASE_URL?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  if (url.username || url.password) return undefined;
  if (url.search || url.hash) return undefined;
  if (url.pathname !== "/v1" && url.pathname !== "/v1/") return undefined;
  return url;
}

function key() {
  const direct = process.env.VAMP_API_KEY?.trim();
  const file = process.env.VAMP_API_KEY_FILE?.trim();
  // Two sources at once make the active credential ambiguous.
  if (direct && file) return undefined;
  let value: string | undefined;
  if (direct) value = direct;
  else if (file) {
    try {
      value = readFileSync(file, "utf8").trim();
    } catch {
      return undefined;
    }
  }
  if (!value) return undefined;
  // The key goes into an HTTP header, so inner whitespace or newlines are invalid.
  return /^[\x21-\x7e]+$/.test(value) ? value : undefined;
}

function model(route: string) {
  return (
    process.env["VAMP_" + route + "_MODEL"]?.trim() ||
    process.env.VAMP_MODEL?.trim() ||
    undefined
  );
}

export function vampReady() {
  // A route-specific model alone is not enough to enable the provider.
  return !!base() && !!key() && !!process.env.VAMP_MODEL?.trim();
}

// Setting errors must never echo the endpoint or the credential.
export function vampUrl() {
  const url = base();
  if (!url) throw new Problem("vamp の接続先設定が不正です", 503);
  url.pathname = "/v1/chat/completions";
  return url.toString();
}

export function vampKey() {
  const value = key();
  if (!value) throw new Problem("vamp の認証情報が設定されていません", 503);
  return value;
}

export function vampModel(route: string, modelId?: string) {
  return need(
    modelId || model(route),
    "vamp のモデル設定がされていません",
    503,
  );
}
