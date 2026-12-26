/** Local-only bridge. No OAuth credential is sent to the yomu host. */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { AddressInfo } from "node:net";
import { need } from "../host/store.ts";
import { z } from "zod";
const dir = homedir() + "/.config/yomu";
const path = dir + "/agent.json";
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const random = () => randomBytes(32).toString("base64url");
const stateSchema = z.object({
  host: z.string(),
  client: z.string().optional(),
  sub: z.string().optional(),
  idToken: z.string().optional(),
  access: z.string().optional(),
  refresh: z.string().optional(),
  expires: z.number().optional(),
  scope: z.string().optional(),
});
function readState() {
  return stateSchema.parse(
    existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8"))
      : { host: "urn:uuid:" + randomUUID() },
  );
}
function save(state: z.infer<typeof stateSchema>) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path + "." + random();
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
}
async function exchange(form: Record<string, string>, nonce?: string) {
  const current = readState(),
    client_id = need(current.client);
  const res = await fetch(issuer + "/api/accounts/oauth/token", {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({ client_id, resource, ...form }),
    signal: AbortSignal.timeout(15000),
  });
  need(res.ok, "再度ログインしてください");
  const data = z
    .object({
      access_token: z.string(),
      expires_in: z.number(),
      scope: z.string().optional(),
      refresh_token: z.string().optional(),
      id_token: z.string().optional(),
    })
    .parse(await res.json());
  const scope = need(data.scope ?? current.scope);
  need(
    scope.split(" ").includes("chatgpt.tokens.use.direct"),
    "ChatGPT の推論が許可されていません",
  );
  if (nonce || data.id_token) {
    const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
    const { payload } = await jwtVerify(need(data.id_token), jwks, {
      issuer,
      audience: client_id,
      requiredClaims: ["exp", "sub"],
    });
    if (nonce) need(payload.nonce === nonce);
    if (current.sub) need(current.sub === payload.sub);
    current.sub = payload.sub;
  }
  save({
    ...current,
    idToken: data.id_token || current.idToken,
    access: data.access_token,
    refresh: data.refresh_token || current.refresh,
    expires: Date.now() + data.expires_in * 1000,
    scope,
  });
  return data.access_token;
}
async function login() {
  const current = readState();
  save(current);
  const state = random(),
    nonce = random(),
    verifier = random();
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const redirect_uri =
    "http://127.0.0.1:" +
    (listener.address() as AddressInfo).port +
    "/auth/callback";
  const params = new URLSearchParams({
    response_type: "code",
    client_id: current.client || "dynamic_agent_client",
    ext_agent_host_id: current.host,
    redirect_uri,
    scope:
      "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    resource,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  if (!current.client) params.set("agent_name_hint", "yomu");
  if (current.idToken) params.set("id_token_hint", current.idToken);
  const callback = new Promise<URLSearchParams>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("sign-in timeout")),
      300000,
    ).unref();
    listener.on("request", (req, res) => {
      const url = new URL(req.url!, "http://127.0.0.1");
      if (
        url.pathname !== "/auth/callback" ||
        url.searchParams.get("state") !== state
      ) {
        res.writeHead(400);
        res.end();
        return;
      }
      clearTimeout(timeout);
      res.end("Return to yomu to check the sign-in result.");
      resolve(url.searchParams);
    });
  });
  try {
    execFile("/usr/bin/open", [
      issuer + "/api/accounts/authorize?" + params.toString(),
    ]);
    const reply = await callback;
    const code = need(reply.get("code"));
    const client = need(reply.get("client_id") || current.client);
    need(
      client !== "dynamic_agent_client" &&
        (!current.client || client === current.client),
    );
    save({ ...current, client });
    await exchange(
      {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri,
      },
      nonce,
    );
    console.log("ChatGPT に接続しました");
  } finally {
    listener.close();
  }
}
async function auth() {
  const s = readState();
  const access =
    s.access && Number(s.expires) > Date.now() + 60000
      ? s.access
      : await exchange({
          grant_type: "refresh_token",
          refresh_token: need(s.refresh),
        });
  return {
    Authorization: "Bearer " + access,
    "Content-Type": "application/json",
  };
}
type Prompt = { system: string; user: string };
async function infer(provider: string, model: string, prompt: Prompt) {
  if (provider === "ollama") {
    const r = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(48000),
      body: JSON.stringify({
        model,
        stream: false,
        format: "json",
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
    });
    return z
      .object({ message: z.object({ content: z.string() }) })
      .parse(await r.json()).message.content;
  }
  const res = await fetch(resource + "/responses", {
    method: "POST",
    headers: await auth(),
    redirect: "error",
    signal: AbortSignal.timeout(48000),
    body: JSON.stringify({
      model,
      store: false,
      stream: true,
      instructions: prompt.system,
      input: [{ role: "user", content: prompt.user }],
    }),
  });
  need(res.ok && res.body);
  let out = "",
    partial = "";
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (partial + chunk).split("\n");
    partial = lines.pop()!;
    for (const line of lines)
      if (line.startsWith("data: ")) {
        const e = JSON.parse(line.slice(6));
        if (e.type === "response.output_text.delta") out += e.delta;
        if (e.type === "response.completed") return need(out);
      }
  }
  throw Error("incomplete response");
}
async function bridge(provider: string, model: string) {
  const origin = new URL(need(process.env.YOMU_ORIGIN));
  need(origin.protocol === "https:" || origin.hostname === "127.0.0.1");
  const secret = need(process.env.YOMU_BRIDGE_TOKEN);
  async function send(action: string, body: object) {
    const r = await fetch(new URL("/v1/bridge/" + action, origin), {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + secret,
      },
      body: JSON.stringify({ provider, ...body }),
      signal: AbortSignal.timeout(12000),
    });
    need(r.ok);
    return r.json();
  }
  while (true) {
    try {
      const job = z
        .object({
          id: z.string(),
          prompt: z.object({ system: z.string(), user: z.string() }),
        })
        .partial()
        .parse(await send("claim", {}));
      if (job.prompt && job.id)
        await send("finish", {
          id: job.id,
          response: await infer(provider, model, job.prompt),
        });
    } catch {
      console.error("接続を確認してください。別のモデルには転送しません。");
    }
    await sleep(2500);
  }
}
const [cmd, model] = process.argv.slice(2);
if (cmd === "login") await login();
else if (cmd === "models") {
  const r = await fetch(resource + "/models", { headers: await auth() });
  need(r.ok);
  console.log(
    z
      .object({ data: z.array(z.object({ id: z.string() })) })
      .parse(await r.json())
      .data.map((x) => x.id),
  );
} else if (cmd === "ollama" || cmd === "chatgpt")
  await bridge(cmd, need(model));
else throw Error("login | models | ollama MODEL | chatgpt MODEL");
