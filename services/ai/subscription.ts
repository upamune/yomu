import { cloudFlash, type Reasoning } from "./models.ts";
import { cloudCompletion } from "./ollama.ts";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { Problem } from "../host/store.ts";
import { ollamaOrigin, verifyCloudModel } from "./ollama.ts";
import { responseSchema, type Prompt } from "./schema.ts";

export const subscriptions = [
  "chatgpt",
  "claude",
  "gemini",
  "ollama-cloud",
] as const;
type Subscription = (typeof subscriptions)[number];
export function isSubscription(id: string): id is Subscription {
  return subscriptions.some((provider) => provider === id);
}
const clients = {
  chatgpt: ["YOMU_CODEX_CLI", "Codex"],
  claude: ["YOMU_CLAUDE_CLI", "Claude Code"],
  gemini: ["YOMU_AGY_CLI", "Antigravity"],
  "ollama-cloud": ["YOMU_OLLAMA_CLI", "Ollama Cloud"],
} as const;

export function executable(provider: Subscription) {
  const file = process.env[clients[provider][0]];
  return file && isAbsolute(file) ? file : undefined;
}

// No shell, inherited API keys, host secrets, workspace or article text in argv.
// Keep stderr private even if a CLI prints a copy of the entire request.
function run(
  file: string,
  cwd: string,
  args: string[],
  input = "",
  env: Record<string, string> = {},
) {
  const user = userInfo().username;
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        cwd,
        timeout: input ? 48000 : 5000,
        killSignal: "SIGKILL",
        maxBuffer: 2 * 1024 * 1024,
        env: {
          HOME: homedir(),
          USER: user,
          LOGNAME: user,
          TMPDIR: tmpdir(),
          PATH: dirname(process.execPath) + ":/usr/local/bin:/usr/bin:/bin",
          LANG: "en_US.UTF-8",
          DISABLE_AUTOUPDATER: "1",
          ...env,
        },
      },
      (error, stdout, stderr) => {
        if (error) reject(new Error("CLI failed"));
        else resolve({ stdout, stderr });
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

async function signedIn(provider: Subscription, file: string, cwd: string) {
  switch (provider) {
    case "chatgpt": {
      const status = await run(file, cwd, ["login", "status"]);
      return /logged in using ChatGPT/i.test(status.stdout + status.stderr);
    }
    case "claude": {
      const { stdout } = await run(file, cwd, [
        "--setting-sources",
        "",
        "auth",
        "status",
        "--json",
      ]);
      const status = JSON.parse(stdout);
      return status.loggedIn && status.authMethod === "claude.ai";
    }
    case "ollama-cloud":
    case "gemini":
      // These CLIs verify their account during inference. No API key is passed.
      return true;
  }
}

function unfence(text: string) {
  return text.trim().replace(/^```(?:json)?\s*([\s\S]+)\s*```$/i, "$1");
}

export async function subscriptionCompletion(
  provider: Subscription,
  prompt: Prompt,
  purpose: string,
  paragraphs: number[],
  beforeSend?: () => void,
  modelId?: string,
  reasoning?: Reasoning,
): Promise<string> {
  const file = executable(provider);
  const name = clients[provider][1];
  if (!file) throw new Problem(name + " が未設定です", 503);
  const cwd = await mkdtemp(join(tmpdir(), "yomu-ai-"));
  try {
    if (!(await signedIn(provider, file, cwd)))
      throw new Problem(name + " に契約アカウントでログインしてください", 503);
    const cloudModel = modelId || process.env.YOMU_OLLAMA_CLOUD_MODEL || "";
    if (provider === "ollama-cloud") await verifyCloudModel(cloudModel);
    const schema = JSON.stringify(responseSchema(purpose, paragraphs, prompt));
    const input =
      prompt.system +
      (purpose === "CHAT" || purpose === "AGENT"
        ? "\n実行は yomu が担当します。必要な操作を JSON のフィールドで指定してください。あなた自身が CLI、ファイル、ネットワーク、外部ツールを操作することは禁止です。\n"
        : "\nツールは使用せず、次のデータだけを参照してください。\n") +
      prompt.user;
    if (provider === "chatgpt")
      await writeFile(join(cwd, "schema.json"), schema, { mode: 0o600 });
    const content =
      "出力は次のスキーマに従う JSON 1 件のみ。コードフェンス不要。\n" +
      schema +
      "\n" +
      input;
    beforeSend?.();
    switch (provider) {
      case "chatgpt": {
        await run(
          file,
          cwd,
          [
            "exec",
            ...(modelId ? ["--model", modelId] : []),
            "--ignore-user-config",
            "--ignore-rules",
            "--skip-git-repo-check",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "-c",
            'web_search="disabled"',
            "-c",
            'model_reasoning_effort="low"',
            ...[
              "apps",
              "shell_tool",
              "unified_exec",
              "hooks",
              "plugins",
              "multi_agent",
              "memories",
            ].flatMap((f) => ["--disable", f]),
            "--output-schema",
            "schema.json",
            "--output-last-message",
            "answer.json",
            "-",
          ],
          input,
        );
        return await readFile(join(cwd, "answer.json"), "utf8");
      }
      case "claude": {
        const { stdout } = await run(
          file,
          cwd,
          [
            "--print",
            ...(modelId ? ["--model", modelId] : []),
            "--no-session-persistence",
            "--disable-slash-commands",
            "--strict-mcp-config",
            "--setting-sources",
            "",
            "--tools",
            "",
            "--output-format",
            "json",
            "--json-schema",
            schema,
          ],
          input,
        );
        const result = JSON.parse(stdout);
        if (result.is_error || !result.structured_output) throw new Error();
        return JSON.stringify(result.structured_output);
      }
      case "ollama-cloud": {
        if (cloudModel === cloudFlash || reasoning)
          return unfence(await cloudCompletion(cloudModel, content, reasoning));
        const { stdout } = await run(
          file,
          cwd,
          [
            "run",
            cloudModel,
            "--hidethinking",
            "--nowordwrap",
            "--truncate=false",
          ],
          content,
          { OLLAMA_HOST: ollamaOrigin, OLLAMA_NOHISTORY: "1" },
        );
        return unfence(stdout);
      }
      case "gemini": {
        // agy --json-schema may append a second, re-encoded answer to the
        // original. Request a single JSON value and validate it in yomu.
        const { stdout } = await run(
          file,
          cwd,
          [
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--model",
            modelId || process.env.YOMU_GEMINI_MODEL || "gemini-4-neon-low",
            "--disable-slash-commands",
            "--sandbox",
            "--no-server",
            "--log-file",
            join(cwd, "cli.log"),
            "--settings",
            JSON.stringify({
              toolPermission: "strict",
              permissions: {
                deny: [
                  "read_file(*)",
                  "write_file(*)",
                  "read_url(*)",
                  "execute_url(*)",
                  "command(*)",
                  "mcp(*)",
                ],
              },
            }),
            "--print-timeout",
            "45s",
          ],
          JSON.stringify({ event: "user", message: { content } }) + "\n",
        );
        for (const line of stdout.trim().split("\n")) {
          const event = JSON.parse(line);
          if (
            event.event === "result" &&
            event.result?.status === "SUCCESS" &&
            typeof event.result?.response === "string"
          )
            return unfence(event.result.response);
        }
        throw new Error();
      }
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(
      name + " のログイン状態・利用上限・バージョンを確認してください",
      503,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
