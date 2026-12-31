import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Article,
  Message,
  Settings,
} from "../../packages/contracts/api.ts";
import { operations, type Op } from "../../packages/contracts/operations.ts";
import type { Collector } from "../host/collector.ts";
import { apply, configure, settingsPatch } from "../host/library.ts";
import { validateURL } from "../host/net.ts";
import { digest, need, normalize, Problem, Store } from "../host/store.ts";
import { ask, enabled, invoke } from "./chat.ts";
import { generalProviders, profile } from "./profiles.ts";
import { agentActions, agentScopes } from "./schema.ts";

export const agentInput = z.strictObject({
  web: z.boolean().optional(),
  question: z.string().trim().min(1).max(3000),
  thread: z.string().uuid().optional(),
  provider: z.enum(generalProviders),
});
export const decisionInput = z.strictObject({
  id: z.string().uuid(),
  accept: z.boolean(),
});
const intent = z.strictObject({
  action: z.enum(agentActions),
  scope: z.enum(agentScopes).default("all"),
  query: z.string().trim().max(160).default(""),
  value: z.string().trim().max(200).default(""),
  text: z.string().trim().max(3000).default(""),
});
type Intent = z.infer<typeof intent>;
type Registration = {
  kind: "subscribe" | "later";
  url: string;
  folder: string;
};
type Change =
  | Registration
  | { kind: "edit"; ops: Op[]; folders?: string }
  | { kind: "settings"; patch: Partial<Settings>; base: string };
type Draft = {
  text: string;
  details?: string[];
  items?: string[];
  change?: Change;
};
const instructions = `あなたは yomu のライブラリ管理アシスタントです。ユーザーの依頼を１種類の操作に変換してください。実行・承認はできません。完了を宣言しないこと。
JSON だけを返す。形式 {"action":"search","scope":"unread","query":"Rust","value":"","text":""}
action は ${agentActions.join(", ")} のいずれか。scope は ${agentScopes.join(", ")} のいずれか。未指定は all。query は記事を絞る検索語一つ、フォルダなら folder:名前。空は全件。「それら」は previous。最新20件まで。
search は検索、read/unread は既読/未読、save/unsave はあとで読む、star/unstar はスター、tag/untag はタグの追加/解除（value にタグ１つ）。folder は購読の移動で query に購読先の名前、value に移動先。
<URL> の購読は subscribe（value に任意のフォルダ名）、記事をあとで読むなら later。URL は生成しない。
overview は設定を確認。設定は value に変更後の値を指定する。times は定時便の全時刻 HH:mm カンマ区切り、weekdays は曜日番号 (日=0) カンマ区切り、learning は関心学習 on/off、days は学習期間 7/21/60、saveSearch/removeSearch は保存検索の語句、translationProfile は記事翻訳の既存プロファイル名。
複数種類の変更・曖昧な依頼は answer で確認し、その他の会話も answer で日本語の text を返す。履歴は文脈のみ。実際の本文・設定・検索結果は閲覧できないので捏造しない。`;
const pageSize = 20;
const short = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 120);
function edit(a: Article, { action, value }: Intent) {
  const base = { id: randomUUID(), target: a.id, base: a.version };
  switch (action) {
    case "read":
    case "unread":
      if (a.read !== (action === "read"))
        return { ...base, field: "read", value: !a.read };
      break;
    case "save":
    case "unsave":
      if (a.saved !== (action === "save"))
        return { ...base, field: "saved", value: !a.saved };
      break;
    case "star":
    case "unstar":
      if ((a.level === "star") !== (action === "star"))
        return {
          ...base,
          field: "manual",
          value: action === "star" ? "star" : "off",
        };
      break;
    case "tag":
    case "untag": {
      const tag = need(
        value.replace(/^#/, "").trim(),
        "タグ名を指定してください",
      );
      if (a.tags.includes(tag) !== (action === "tag"))
        return {
          ...base,
          field: "tags",
          value:
            action === "tag"
              ? [...a.tags, tag]
              : a.tags.filter((t) => t !== tag),
        };
    }
  }
}
function articles(db: Store, input: Intent, previous: string[]): Draft {
  const { query, scope, action, value } = input;
  const inFolder = query.startsWith("folder:");
  const hits =
    scope === "previous"
      ? [...db.many("articles", previous).values()]
      : db.find(
          inFolder ? "" : query,
          inFolder ? need(query.slice(7)) : undefined,
          {
            limit: pageSize + 1,
            scope: scope === "all" ? undefined : scope,
          },
        );
  const selection = hits.slice(0, pageSize);
  if (!selection.length)
    return {
      text: "該当する記事がありません。検索語や対象を変えてみてください。",
      items: [],
    };
  const describe = (a: Article) => short(a.title) + " · " + short(a.source);
  const prefix = hits.length > pageSize ? "最新20件のうち、" : "";
  const items = selection.map((a) => a.id);
  if (action === "search")
    return {
      text:
        hits.length > pageSize
          ? "最新20件を表示しています。"
          : selection.length + "件見つかりました。",
      details: selection.map(describe),
      items,
    };
  const names: Partial<Record<Intent["action"], string>> = {
    read: "既読にする",
    unread: "未読に戻す",
    save: "あとで読むに保存",
    unsave: "保存を解除",
    tag: "タグ「" + value + "」を追加",
    untag: "タグ「" + value + "」を解除",
    star: "スターを付ける",
    unstar: "スターを外す",
  };
  const ops = operations.parse(
    selection.map((a) => edit(a, input)).filter(Boolean),
  );
  if (!ops.length) return { text: "対象はすでに指定の状態です。", items };
  const changed = new Set(ops.map((o) => o.target));
  const details = selection.filter((a) => changed.has(a.id)).map(describe);
  if (action === "save")
    details.unshift("保存時の設定に従い、本文の取得や AI 処理が始まります。");
  return {
    text: prefix + ops.length + "件を" + need(names[action]),
    details,
    items,
    change: { kind: "edit", ops },
  };
}
function settingsDraft(
  s: Settings,
  { action, value }: Intent,
): Draft | undefined {
  const change = (
    label: string,
    before: string,
    after: string,
    patch: Partial<Settings>,
  ): Draft => ({
    text: label,
    details: [(before || "未設定") + " → " + after],
    change: {
      kind: "settings",
      base: digest(JSON.stringify(s)),
      patch: settingsPatch.parse(patch),
    },
  });
  switch (action) {
    case "overview":
      return {
        text: "ライブラリの設定",
        details: [
          "定時便　" + s.times.join("、") + "（" + s.zone + "）",
          "曜日　" + s.weekdays.map((i) => "日月火水木金土"[i]).join("・"),
          "関心の学習　" + (s.enabled ? s.days + "日間" : "オフ"),
          "翻訳　" + (profile(s, "translation")?.name ?? "未設定"),
          "プロファイル　" +
            (s.ai?.profiles.map((p) => p.name).join("、") || "なし"),
        ],
      };
    case "times": {
      const times = [
        ...new Set(value.split(/[,、]/).map((t) => t.trim().padStart(5, "0"))),
      ].sort();
      return change(
        "定時便の時刻を変更（" + s.zone + "）",
        s.times.join("、"),
        times.join("、"),
        { times },
      );
    }
    case "weekdays": {
      need(/^[0-6](,[0-6])*$/.test(value));
      const weekdays = [...new Set(value.split(",").map(Number))].sort();
      const label = (list: number[]) =>
        list.map((i) => "日月火水木金土"[i]).join("・");
      return change("定時便の曜日を変更", label(s.weekdays), label(weekdays), {
        weekdays,
      });
    }
    case "days":
      return change("関心の学習期間を変更", s.days + "日", value + "日", {
        days: Number(value),
      });
    case "learning":
      need(["on", "off"].includes(value));
      return change(
        "関心の学習を変更",
        s.enabled ? "オン" : "オフ",
        value === "on" ? "オン" : "オフ",
        { enabled: value === "on" },
      );
    case "saveSearch":
    case "removeSearch": {
      const add = action === "saveSearch";
      const searches = new Set(s.searches);
      if (add) searches.add(need(value));
      else searches.delete(need(value));
      return change(
        "検索「" + value + "」",
        s.searches.includes(value) ? "保存済み" : "未保存",
        add ? "保存" : "解除",
        { searches: [...searches] },
      );
    }
    case "translationProfile": {
      const ai = need(s.ai, "先に AI の設定でプロファイルを作成してください");
      const p = need(
        ai.profiles.find((p) => p.name === value),
        "そのプロファイルは見つかりません。",
      );
      return change(
        "記事の翻訳先を変更",
        profile(s, "translation")?.name ?? "未設定",
        p.name + "（" + p.provider + " / " + p.model + " に本文を送信）",
        {
          ai: { ...ai, assignments: { ...ai.assignments, translation: p.id } },
        },
      );
    }
  }
}
function draft(
  db: Store,
  input: Intent,
  url: string | undefined,
  previous: string[],
): Draft {
  const { action, query, value } = input;
  if (action === "answer") return { text: need(input.text) };
  if (action === "later" || action === "subscribe") {
    if (!url) return { text: "追加する公開 URL を貼り付けてください。" };
    const folder = action === "subscribe" ? value : "";
    return {
      text:
        action === "later"
          ? "あとで読むに追加"
          : "フィードを購読" + (folder ? " · " + folder : ""),
      details: [
        url,
        action === "later"
          ? "保存時の設定に従って AI 処理が始まります。"
          : "フィードを検出して登録します。",
      ],
      change: { kind: action, url, folder },
    };
  }
  if (action === "folder") {
    const sources = db
      .all("sources")
      .filter(
        (s) =>
          !s.single &&
          s.status !== "停止" &&
          normalize(s.title).includes(normalize(need(query))),
      );
    if (!sources.length || sources.length > pageSize)
      return { text: "購読先の名前をもう少し具体的に指定してください。" };
    const ops = operations.parse(
      sources.map((s) => ({
        target: s.id,
        base: 0,
        field: "folder",
        id: randomUUID(),
        value: [need(value)],
      })),
    );
    return {
      text: sources.length + "件のフォルダを「" + value + "」に変更",
      details: sources.map(
        (s) =>
          short(s.title) +
          "　" +
          ([s.folder, ...(s.extraFolders ?? [])].filter(Boolean).join("、") ||
            "未分類") +
          " → " +
          value,
      ),
      change: { kind: "edit", ops, folders: digest(JSON.stringify(sources)) },
    };
  }
  return settingsDraft(db.settings, input) ?? articles(db, input, previous);
}

const link = /https?:\/\/[^\s<>"「」『』、。]+/giu;
// Japanese requests often run straight on from the pasted address.
const trailingRequest =
  /[をの](?:購読|登録|追加|保存|あとで読む|後で読む)[\p{Script=Hiragana}\p{Script=Han}！？]*$/u;
const hideLinks = (s: string) =>
  s.replace(link, (part) => "<URL>" + (part.match(trailingRequest)?.[0] ?? ""));
function publicLink(question: string) {
  const urls = question.match(link) ?? [];
  if (!urls.length) return;
  need(urls.length === 1, "URL は1件ずつ指定してください。");
  const raw = need(urls[0]).replace(trailingRequest, "");
  need(URL.canParse(raw), "URL を確認してください。");
  const url = validateURL(raw);
  need(
    ![...url.searchParams.keys()].some((k) =>
      /token|password|signature|secret|^key$|^auth|^x-amz-/i.test(k),
    ),
    "認証情報のない公開 URL を指定してください。",
  );
  return url.href;
}
export async function planAgent(db: Store, body: unknown, call = invoke) {
  const req = agentInput.parse(body);
  const route = profile(db.settings, "library");
  const provider = route?.provider ?? req.provider;
  need(
    provider === req.provider && enabled().includes(provider),
    "ライブラリの AI 設定を確認してください",
    409,
  );
  // Web answers cannot request library edits or change settings.
  if (req.web) return ask(db, req, "WEB_AGENT", call);
  const url = publicLink(req.question);
  const thread = req.thread ?? randomUUID();
  const past = req.thread
    ? db
        .rows(
          `SELECT body FROM library WHERE kind='messages' AND body IS NOT NULL
    AND json_extract(body,'$.thread')=? AND json_extract(body,'$.provider')=?
    AND json_extract(body,'$.agent') IS NOT NULL ORDER BY json_extract(body,'$.at') DESC,seq DESC LIMIT 12`,
          thread,
          provider,
        )
        .map((row) => JSON.parse(row.body) as Message)
    : [];
  // Local titles, notes, search results and settings never become model input.
  const history = past
    .slice(0, 8)
    .reverse()
    .map((m) => ({
      state: m.agent?.state,
      question: m.role === "user" ? hideLinks(m.text).slice(0, 600) : undefined,
      matches: m.agent?.items?.length,
    }));
  const raw = await call(
    db,
    provider,
    {
      system: instructions,
      user: JSON.stringify({ history, question: hideLinks(req.question) }),
    },
    [],
    "AGENT",
    undefined,
    route?.model,
    route?.reasoning,
  );
  let intentData: Intent;
  try {
    intentData = intent.parse(JSON.parse(raw));
  } catch {
    throw new Problem(
      "操作を読み取れませんでした。依頼を一つに絞って再送してください。",
      422,
    );
  }
  const previous = past.find((m) => m.agent?.items)?.agent?.items ?? [];
  const {
    text,
    details = [],
    change,
    items,
  } = draft(
    db,
    intentData,
    url ?? publicLink(past.find((m) => m.role === "user")?.text ?? ""),
    previous,
  );
  const at = db.now(),
    id = randomUUID();
  const expires = change ? at + 15 * 60000 : undefined;
  const common = { thread, provider, model: route?.model, citations: [] };
  const answer: Message = {
    ...common,
    id,
    role: "assistant",
    text,
    at: at + 1,
    agent: { state: change ? "review" : "answer", details, items, expires },
  };
  db.atomic(() => {
    db.put("messages", {
      ...common,
      id: randomUUID(),
      role: "user",
      text: req.question,
      at,
      agent: { state: "request", details: [] },
    });
    if (change) {
      db.run("DELETE FROM pending WHERE id LIKE 'agent:%' AND expires<=?", at);
      db.run(
        "INSERT INTO pending VALUES(?,?,?)",
        "agent:" + id,
        db.seal(JSON.stringify(change)),
        expires!,
      );
    }
    db.put("messages", answer);
  });
  return answer;
}

function execute(
  db: Store,
  device: string,
  change: Exclude<Change, Registration>,
) {
  const stale = "確認中に対象が変わりました。もう一度依頼してください。";
  if (change.kind === "settings") {
    need(change.base === digest(JSON.stringify(db.settings)), stale, 409);
    configure(db, change.patch);
    return;
  }
  const ids = change.ops.map((o) => o.target);
  if (change.folders) {
    const sources = db.many("sources", ids);
    need(
      change.folders ===
        digest(JSON.stringify(ids.map((id) => sources.get(id)))),
      stale,
      409,
    );
  } else {
    const current = db.many("articles", ids);
    need(
      change.ops.every((o) => current.get(o.target)?.version === o.base),
      stale,
      409,
    );
  }
  need(!apply(db, device, change.ops).conflicts.length, stale, 409);
}
async function register(
  collector: Collector,
  device: string,
  change: Registration,
) {
  if (change.kind === "later") {
    await collector.later({ url: change.url }, device);
    return;
  }
  const { feeds } = await collector.discover(change.url);
  need(
    feeds.length === 1,
    "購読候補を一つに絞れません。フィードの URL を直接指定してください。",
  );
  const target = validateURL(feeds[0].url);
  need(
    target.origin === new URL(change.url).origin,
    "別サイトのフィードです。購読画面から配信先を確認してください。",
  );
  await collector.subscribe({ url: target.href, folder: change.folder });
}
export async function decideAgent(
  db: Store,
  collector: Collector,
  device: string,
  body: unknown,
) {
  const { id, accept } = decisionInput.parse(body);
  const key = "agent:" + id;
  const message = need(db.get("messages", id), "操作がありません", 404);
  need(message.role === "assistant", "操作がありません", 404);
  const agent = need(message.agent);
  function finish(
    state: "declined" | "applied" | "failed" | "running",
    reason?: string,
  ) {
    const result: Message = {
      ...message,
      agent: {
        ...agent,
        state,
        expires: undefined,
        details: reason ? [reason, ...agent.details] : agent.details,
      },
    };
    db.put("messages", result);
    return result;
  }
  if (agent.state !== "review") return message;
  const result = db.atomic(() => {
    const pending = db.one(
      "SELECT action,expires FROM pending WHERE id=?",
      key,
    );
    db.run("DELETE FROM pending WHERE id=?", key);
    if (!accept) return finish("declined");
    if (!pending || pending.expires <= db.now())
      return finish(
        "failed",
        "確認期限が過ぎました。もう一度依頼してください。",
      );
    const change = JSON.parse(db.open(pending.action)) as Change;
    if (change.kind === "edit" || change.kind === "settings") {
      execute(db, device, change);
      return finish("applied");
    }
    finish("running");
    return change;
  });
  if (!("kind" in result)) return result;
  try {
    await register(collector, device, result);
    return finish("applied");
  } catch (e) {
    return finish(
      "failed",
      e instanceof Problem
        ? e.message
        : "登録できませんでした。URL を確認してください。",
    );
  }
}
