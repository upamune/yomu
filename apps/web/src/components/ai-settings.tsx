import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Languages,
  Library,
  MessageCircle,
  NotebookPen,
  Plus,
  Rss,
  TextAlignStart,
} from "lucide-react";
import { useState } from "react";

import type { AIConfig, AIProfile, AIUse, Settings } from "../lib/library";
import { profileFor, providerLabel } from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { Sheet, useAction } from "./common";
import { Action } from "./ui/controls";

const tasks = {
  rssSummary: ["RSS の要約", Rss],
  rssTranslation: ["RSS の翻訳", Languages],
  laterSummary: ["あとで読むの要約", Bookmark],
  edition: ["定時便の要約", TextAlignStart],
  translation: ["記事の翻訳", BookOpen],
  article: ["記事への質問", MessageCircle],
  library: ["ライブラリへの質問", Library],
  wiki: ["Wiki の編集", NotebookPen],
} as const;
const ids = Object.keys(tasks) as AIUse[];
const empty: AIConfig = { revision: 0, profiles: [], assignments: {} };
function uses(ai: AIConfig, id: string) {
  return ids
    .filter((key) => ai.assignments[key] === id)
    .map((key) => tasks[key][0]);
}
function describe(p: AIProfile) {
  return `${providerLabel(p.provider)} · ${p.model}`;
}
function target(ai: AIConfig, usage: AIUse, id?: string) {
  const assignments = { ...ai.assignments, [usage]: id };
  return { ...ai, assignments };
}
function hint(settings: Settings, usage: AIUse) {
  if (usage === "edition") {
    return "選ぶと定時便の発行時に、先頭の記事を送信して要約します。標準ではサーバーの設定に従います。";
  }
  if (usage === "laterSummary") {
    return settings.later?.provider
      ? "これから保存する記事の要約に使います。"
      : "保存時の要約はオフです。「あとで読むの自動保存と AI」で有効にできます。";
  }
  if (usage.startsWith("rss")) {
    return settings.rss?.provider
      ? "「RSS の要約と翻訳」で選んだ配信元の新着記事に使います。"
      : "自動生成はオフです。「RSS の要約と翻訳」で配信元を選んでください。";
  }
  return "この操作で最初に使うプロファイルを選びます。";
}
function TaskRow({ usage, choose }: { usage: AIUse; choose: () => void }) {
  const {
    library: { settings },
  } = useReader();
  const p = profileFor(settings, usage);
  const [name, Icon] = tasks[usage];
  return (
    <button className="row ai-task" type="button" onClick={choose}>
      <span>
        <Icon size={17} />
        {name}
      </span>
      <span>
        {p?.name ?? "標準"}
        {p && (
          <small>
            {settings.providers.includes(p.provider) ? p.model : "利用不可"}
          </small>
        )}
      </span>
    </button>
  );
}
interface Options {
  ai: AIConfig;
  edit: (value: AIProfile) => void;
  save: (value: AIConfig) => void;
}
function ProfileList({
  ai,
  edit,
  pick,
}: {
  ai: AIConfig;
  edit: Options["edit"];
  pick: (use: AIUse) => void;
}) {
  return (
    <>
      {["自動処理", "読む・調べる"].map((name, index) => (
        <section key={name}>
          <h3>{name}</h3>
          {ids.slice(index * 4, index * 4 + 4).map((id) => (
            <TaskRow key={id} usage={id} choose={() => pick(id)} />
          ))}
        </section>
      ))}
      <h3>プロファイル</h3>
      {ai.profiles.map((p) => (
        <button
          className="row"
          type="button"
          key={p.id}
          onClick={() => edit(p)}
        >
          <span>
            {p.name}
            <small>{describe(p)}</small>
          </span>
          <small>{uses(ai, p.id).length} 用途</small>
        </button>
      ))}
    </>
  );
}
function Picker({ ai, usage, edit, save }: { usage: AIUse } & Options) {
  const {
    library: { settings },
  } = useReader();
  const current = profileFor(settings, usage);
  return (
    <>
      <p>{hint(settings, usage)}</p>
      <button
        type="button"
        className="row"
        onClick={() => save(target(ai, usage))}
      >
        標準{!current && <Check size={18} />}
      </button>
      {ai.profiles.map((p) => (
        <button
          disabled={!settings.providers.includes(p.provider)}
          type="button"
          key={p.id}
          className="row"
          onClick={() => save(target(ai, usage, p.id))}
        >
          <span>
            {p.name}
            <small>{describe(p)}</small>
          </span>
          {p.id === current?.id && <Check size={18} />}
        </button>
      ))}
      {current && (
        <button
          className="row"
          type="button"
          onClick={() =>
            edit({ ...current, id: "", name: `${current.name} のコピー` })
          }
        >
          <span>
            <Copy size={17} />
            現在の設定を複製して編集
          </span>
        </button>
      )}
    </>
  );
}
function ModelNote({ provider }: { provider: string }) {
  if (provider === "ollama-cloud") {
    return (
      <p>
        CLI 接続では登録済みのテキスト専用モデルを、:cloud
        などの末尾を含めて指定します。
      </p>
    );
  }
  return <p>接続先で使えるモデル ID を入力してください。</p>;
}
function Editor({
  ai,
  draft,
  edit,
  save,
  usage,
}: { draft: AIProfile; usage?: AIUse } & Options) {
  const {
    library: {
      settings: { providers },
    },
  } = useReader();
  const affected = uses(ai, draft.id);
  const [confirm, setConfirm] = useState(false);
  const submit = () => {
    const value = {
      ...draft,
      id: draft.id || crypto.randomUUID(),
      name: draft.name.trim(),
      model: draft.model.trim(),
    };
    const profiles = draft.id
      ? ai.profiles.map((p) => (p.id === draft.id ? value : p))
      : [...ai.profiles, value];
    const config = { ...ai, profiles };
    save(usage ? target(config, usage, value.id) : config);
  };
  const remove = () =>
    save({ ...ai, profiles: ai.profiles.filter((p) => p.id !== draft.id) });
  const label = usage ? "作成して選択" : "保存";
  return (
    <div className="later-form">
      <label>
        名前
        <input
          value={draft.name}
          maxLength={60}
          placeholder="例　速さ優先"
          onChange={(e) => edit({ ...draft, name: e.target.value })}
        />
      </label>
      <label>
        プロバイダー
        <select
          value={draft.provider}
          onChange={(e) =>
            edit({ ...draft, provider: e.target.value, model: "" })
          }
        >
          {!providers.includes(draft.provider) && (
            <option value={draft.provider} disabled>
              利用不可
            </option>
          )}
          {providers.map((id) => (
            <option key={id} value={id}>
              {providerLabel(id)}
            </option>
          ))}
        </select>
      </label>
      <label>
        モデル ID
        <input
          value={draft.model}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={160}
          onChange={(e) => edit({ ...draft, model: e.target.value })}
        />
      </label>
      <ModelNote provider={draft.provider} />
      {affected.length > 0 && (
        <p>
          変更先（{affected.length} 用途）　{affected.join("、")}
        </p>
      )}
      <Action
        primary
        disabled={
          !draft.name.trim() ||
          !draft.model.trim() ||
          !providers.includes(draft.provider)
        }
        onClick={submit}
      >
        {label}
      </Action>
      {draft.id && !affected.length && (
        <button
          className="danger"
          type="button"
          onClick={() => (confirm ? remove() : setConfirm(true))}
        >
          {confirm ? "削除を確定" : "プロファイルを削除"}
        </button>
      )}
    </div>
  );
}
export function AISettings() {
  const {
    library: { settings },
    notify,
  } = useReader();
  const { busy, run, notice, clearError } = useAction();
  const [usage, setUsage] = useState<AIUse>();
  const [draft, setDraft] = useState<AIProfile>();
  const pick = setUsage;
  const edit = setDraft;
  const [ai, setAI] = useState(settings.ai ?? empty);
  const reset = () => {
    pick(undefined);
    edit(undefined);
    clearError();
  };
  const save = (value: AIConfig) =>
    run(async () => {
      const result = await request<Settings>("settings", { ai: value }, "PUT");
      await sync();
      setAI(result.ai ?? empty);
      reset();
      notify("AI の設定を保存しました");
    });
  const header = usage ? tasks[usage][0] : "AI の設定";
  const options = { ai, edit, save };
  const title = draft?.id ? "プロファイルを編集" : "新しいプロファイル";
  return (
    <Sheet title={draft ? title : header}>
      <fieldset disabled={busy} className="ai-settings">
        {(usage || draft) && (
          <button
            type="button"
            className="ai-back"
            onClick={() => {
              clearError();
              if (draft) {
                edit(undefined);
              } else {
                pick(undefined);
              }
            }}
          >
            <ArrowLeft size={16} />
            {draft ? header : "AI の設定"}
          </button>
        )}
        {draft ? (
          <Editor {...options} draft={draft} usage={usage} />
        ) : (
          <Profiles {...options} usage={usage} pick={pick} />
        )}
        {notice}
      </fieldset>
    </Sheet>
  );
}

function Profiles({
  ai,
  edit,
  save,
  usage,
  pick,
}: Options & { usage?: AIUse; pick: (id: AIUse) => void }) {
  const { library } = useReader();
  const [provider] = library.settings.providers;
  const options = { ai, edit, save };
  return (
    <>
      {usage ? (
        <Picker {...options} usage={usage} />
      ) : (
        <ProfileList ai={ai} edit={edit} pick={pick} />
      )}
      {provider ? (
        <button
          type="button"
          className="row ai-new"
          onClick={() => edit({ id: "", provider, name: "", model: "" })}
        >
          <span>
            <Plus size={18} />
            新しいプロファイル
          </span>
        </button>
      ) : (
        <p>サーバーで AI プロバイダーを接続すると、プロファイルを作れます。</p>
      )}
    </>
  );
}
