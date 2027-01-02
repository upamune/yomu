import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  SlidersHorizontal,
  Copy,
  Languages,
  Library,
  ListFilter,
  Layers,
  Sparkles,
  Plus,
  Rss,
  TextAlignStart,
} from "lucide-react";
import { useState } from "react";

import { Select } from "@/components/ui/select";

import type { AIConfig, AIProfile, AIUse, Settings } from "../lib/library";
import { profileFor, providerLabel, useDeviceProvider } from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { Sheet, useAction } from "./common";
import { LaterSettings } from "./later";
import { RssSettings } from "./rss-settings";
import { Action } from "./ui/controls";
import { VampSettings } from "./vamp-settings";

const translationTasks = new Set<AIUse>(["translation", "rssTranslation"]);
const thinkingLabels = {
  none: "オフ（none）",
  low: "低",
  high: "高",
  max: "最大",
};
const decisionModels = new Set(["clef-2:cloud", "clef:cloud"]);
const tasks = {
  default: ["デフォルト", Layers],
  selection: ["記事の選別", ListFilter],
  rssSummary: ["RSS の要約", Rss],
  rssTranslation: ["RSS の翻訳", Languages],
  laterSummary: ["あとで読むの要約", Bookmark],
  edition: ["朝のブリーフィング", TextAlignStart],
  translation: ["記事の翻訳", BookOpen],
  article: ["記事への質問", Sparkles],
  library: ["ライブラリへの質問", Library],
} as const;
const ids = Object.keys(tasks) as AIUse[];
const sections = { rss: "要約と翻訳の自動生成", later: "自動保存と要約" };
type Section = keyof typeof sections;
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
function selectionHint(settings: Settings) {
  const status =
    settings.enabled && settings.later?.minimum
      ? "自動保存はオンです。"
      : "自動保存は停止中です。開始するには「自動保存と要約」と関心の学習を有効にします。";
  return `${status} デフォルトではサーバー内で選別します。Clef は外部送信を許可した購読元ごとに、新着の見出し・抜粋・関心スコア・同じ話題の既読有無を最大 12 件、Ollama Cloud に送ります。利用料がかかります。`;
}
function rssHint(settings: Settings) {
  return settings.rss?.provider
    ? "「要約と翻訳の自動生成」で選んだ配信元の新着記事に使います。"
    : "自動生成はオフです。「要約と翻訳の自動生成」で配信元を選んでください。";
}
function hint(settings: Settings, usage: AIUse) {
  if (usage === "default") {
    return "個別に指定していない翻訳・質問 と、有効にした RSS・保存時の要約に使います。選別と朝のブリーフィングには適用しません。";
  }
  if (usage === "selection") {
    return selectionHint(settings);
  }
  if (usage === "edition") {
    return "選ぶと朝のブリーフィングの発行時に、記事を送信して話題ごとにまとめます。デフォルトではサーバーの設定に従います。";
  }
  if (usage === "laterSummary") {
    return settings.later?.provider
      ? "これから保存する記事の要約に使います。"
      : "保存時の要約はオフです。「自動保存と要約」で有効にできます。";
  }
  if (usage.startsWith("rss")) {
    return rssHint(settings);
  }
  return "この操作で最初に使うプロファイルを選びます。";
}
function DeviceProvider() {
  const { providers, provider, choose } = useDeviceProvider();
  if (!providers.length) {
    return (
      <p>
        この画面で vamp に接続するか、サーバーで別の接続先を有効にしてください。
      </p>
    );
  }
  return (
    <label className="ai-device">
      この端末のデフォルト
      <Select value={provider} onChange={(event) => choose(event.target.value)}>
        {!provider && (
          <option value="" disabled>
            接続先を選んでください
          </option>
        )}
        {providers.map((id) => (
          <option key={id} value={id}>
            {providerLabel(id)}
          </option>
        ))}
      </Select>
    </label>
  );
}
function standard(settings: Settings, usage: AIUse) {
  switch (usage) {
    case "selection": {
      return "サーバー内で選別";
    }
    case "edition": {
      return "サーバーの設定";
    }
    case "laterSummary": {
      return providerLabel(settings.later?.provider ?? "");
    }
    case "rssSummary":
    case "rssTranslation": {
      return providerLabel(settings.rss?.provider ?? "");
    }
    default: {
      return "";
    }
  }
}
function resetLabel(settings: Settings, usage: AIUse) {
  if (usage === "default") {
    return "指定しない";
  }
  if (usage === "selection" || usage === "edition") {
    return standard(settings, usage);
  }
  return "デフォルト";
}
function assignmentLabel(settings: Settings, usage: AIUse) {
  const current = profileFor(settings, usage);
  if (!current) {
    return standard(settings, usage) || "未設定";
  }
  if (!settings.providers.includes(current.provider)) {
    return "利用不可";
  }
  return settings.ai?.assignments[usage] ? (
    current.name
  ) : (
    <small>デフォルト</small>
  );
}
function TaskRow({ usage, choose }: { usage: AIUse; choose: () => void }) {
  const {
    library: { settings },
  } = useReader();
  const [name, Icon] = tasks[usage];
  return (
    <button className="row ai-task" type="button" onClick={choose}>
      <span>
        <Icon size={17} />
        {name}
      </span>
      <span>{assignmentLabel(settings, usage)}</span>
    </button>
  );
}
function automationStatus(settings: Settings, section: Section) {
  const { rss, later, enabled } = settings;
  if (section === "rss") {
    return rss?.provider
      ? `フォルダ ${rss.folders.length} ・ フィード ${rss.feeds.length}`
      : "オフ";
  }
  const threshold =
    later?.minimum && enabled ? `${later.minimum} 点以上` : "手動";
  return threshold + (later?.provider ? " ・ 要約オン" : " ・ 要約オフ");
}
function AutomationRow({
  section,
  open,
}: {
  section: Section;
  open: () => void;
}) {
  const { library } = useReader();
  return (
    <button
      type="button"
      className="row ai-task ai-automation"
      onClick={open}
      aria-label={sections[section]}
      aria-describedby={`ai-${section}-status`}
    >
      <span>
        <SlidersHorizontal size={17} />
        {sections[section]}
      </span>
      <span id={`ai-${section}-status`}>
        {automationStatus(library.settings, section)}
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
  configure,
}: {
  ai: AIConfig;
  edit: Options["edit"];
  pick: (use: AIUse) => void;
  configure: (section: Section) => void;
}) {
  const row = (id: AIUse) => (
    <TaskRow key={id} usage={id} choose={() => pick(id)} />
  );
  return (
    <>
      {row("default")}
      {!ai.assignments.default && <DeviceProvider />}
      <h3>読む・調べる</h3>
      {row("translation")}
      {row("article")}
      {row("library")}
      <h3>RSS</h3>
      <AutomationRow section="rss" open={() => configure("rss")} />
      {row("rssSummary")}
      {row("rssTranslation")}
      <h3>あとで読む</h3>
      <AutomationRow section="later" open={() => configure("later")} />
      {row("selection")}
      {row("laterSummary")}
      <h3>朝のブリーフィング</h3>
      {row("edition")}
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
  const current = ai.profiles.find((p) => p.id === ai.assignments[usage]);
  return (
    <>
      <p>{hint(settings, usage)}</p>
      {usage === "default" && current && (
        <button
          type="button"
          className="row ai-new"
          onClick={() => edit(current)}
        >
          デフォルトを編集
        </button>
      )}
      <button
        type="button"
        className="row"
        onClick={() => save(target(ai, usage))}
      >
        {resetLabel(settings, usage)}
        {!current && <Check size={18} />}
      </button>
      {ai.profiles
        .filter(
          (p) =>
            decisionModels.has(p.model) === (usage === "selection") &&
            (p.provider !== "plamo" || translationTasks.has(usage))
        )
        .map((p) => (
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
function profileProviders(
  providers: string[],
  ai: AIConfig,
  id: string,
  usage?: AIUse
) {
  return (!usage || translationTasks.has(usage)) &&
    ids.every((key) => ai.assignments[key] !== id || translationTasks.has(key))
    ? providers
    : providers.filter((p) => p !== "plamo");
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
  const allowed = profileProviders(providers, ai, draft.id, usage);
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
  const label = usage && !draft.id ? "作成して選択" : "保存";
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
      <ModelFields
        draft={draft}
        edit={edit}
        providers={allowed}
        decision={selectionEditor(usage, ai, draft.id)}
      />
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
          !allowed.includes(draft.provider)
        }
        onClick={submit}
      >
        {label}
      </Action>
      {draft.id && !affected.length && (
        <Action
          variant="destructive"
          onClick={() => (confirm ? remove() : setConfirm(true))}
        >
          {confirm ? "削除を確定" : "プロファイルを削除"}
        </Action>
      )}
    </div>
  );
}
function Back({
  label = "AI の設定",
  back,
}: {
  label?: string;
  back: () => void;
}) {
  return (
    <button className="ai-back" type="button" onClick={back}>
      <ArrowLeft size={16} />
      {label}
    </button>
  );
}
interface ProfileEdit {
  ai: AIConfig;
  target: AIUse | AIProfile;
}
export function AISettings({ initial }: { initial?: Section }) {
  const [screen, setScreen] = useState<ProfileEdit>();
  const [vamp, setVamp] = useState(false);
  const { library, open: show } = useReader();
  const configure = (section?: Section) =>
    show({ kind: "aiSettings", section });
  const back = () => (initial ? configure() : setScreen(undefined));
  if (initial) {
    const Form = initial === "rss" ? RssSettings : LaterSettings;
    return (
      <Sheet key={initial} title={sections[initial]}>
        <Back back={back} />
        <Form onSaved={back} />
      </Sheet>
    );
  }
  if (screen) {
    return <ProfileSettings {...screen} close={back} />;
  }
  if (vamp) {
    return (
      <Sheet key="vamp" title="vamp の接続">
        <div className="ai-settings">
          <Back back={() => setVamp(false)} />
          <VampSettings />
        </div>
      </Sheet>
    );
  }
  // Keep the overview live, but edit against the revision the user opened.
  const ai = library.settings.ai ?? empty;
  const open = (value: AIUse | AIProfile) => setScreen({ ai, target: value });
  return (
    <Sheet title="AI の設定">
      <div className="ai-settings">
        <ProfileList ai={ai} pick={open} edit={open} configure={configure} />
        <AddProfile edit={open} />
        <h3>接続</h3>
        <button
          type="button"
          className="row ai-task"
          aria-describedby="ai-vamp-status"
          onClick={() => setVamp(true)}
        >
          <span>
            <Sparkles size={17} />
            vamp
          </span>
          <span id="ai-vamp-status">
            {library.settings.vampBaseUrl ? "接続中" : "未接続"}
          </span>
        </button>
      </div>
    </Sheet>
  );
}
function editorTitle(draft: AIProfile) {
  return draft.id ? "プロファイルを編集" : "新しいプロファイル";
}
function ProfileSettings({
  ai,
  target: initial,
  close,
}: ProfileEdit & { close: () => void }) {
  const { notify } = useReader();
  const { busy, run, notice, clearError } = useAction();
  const usage = typeof initial === "string" ? initial : undefined;
  const [draft, setDraft] = useState(
    typeof initial === "string" ? undefined : initial
  );
  const back = () => {
    if (usage && draft) {
      clearError();
      setDraft(undefined);
    } else {
      close();
    }
  };
  const save = (value: AIConfig) =>
    run(async () => {
      await request("settings", { ai: value }, "PUT");
      await sync();
      close();
      notify("AI の設定を保存しました");
    });
  const header = usage ? tasks[usage][0] : "AI の設定";
  const title = draft ? editorTitle(draft) : header;
  const options = { ai, edit: setDraft, save };
  return (
    <Sheet key={title} title={title}>
      <fieldset disabled={busy} className="ai-settings">
        <Back label={draft ? header : undefined} back={back} />
        {draft ? (
          <Editor {...options} draft={draft} usage={usage} />
        ) : (
          usage && <Choices {...options} usage={usage} />
        )}
        {notice}
      </fieldset>
    </Sheet>
  );
}
function Choices({ usage, ...options }: Options & { usage: AIUse }) {
  return (
    <>
      <Picker {...options} usage={usage} />
      {usage === "selection" ? (
        <AddDecision edit={options.edit} />
      ) : (
        <AddProfile edit={options.edit} />
      )}
    </>
  );
}
function AddProfile({ edit }: { edit: Options["edit"] }) {
  const { library } = useReader();
  if (!library.settings.providers.length) {
    return <p>「AI の設定」で接続先を用意すると、プロファイルを作れます。</p>;
  }
  return (
    <button
      type="button"
      className="row ai-new"
      onClick={() => edit({ id: "", provider: "", name: "", model: "" })}
    >
      <span>
        <Plus size={18} />
        新しいプロファイル
      </span>
    </button>
  );
}

function ThinkingField({
  draft,
  edit,
  options,
}: {
  draft: AIProfile;
  edit: Options["edit"];
  options: (keyof typeof thinkingLabels)[];
}) {
  if (!options.length) {
    return null;
  }
  return (
    <label>
      思考レベル
      <Select
        value={draft.reasoning ?? options[0]}
        onChange={(e) =>
          edit({
            ...draft,
            reasoning: options.find((v) => v === e.target.value),
          })
        }
      >
        {options.map((level) => (
          <option key={level} value={level}>
            {thinkingLabels[level]}
          </option>
        ))}
      </Select>
    </label>
  );
}
function TextModel({
  draft,
  edit,
}: {
  draft: AIProfile;
  edit: Options["edit"];
}) {
  const { library } = useReader();
  const models = library.settings.models?.[draft.provider] ?? [];
  const [custom, setCustom] = useState(
    Boolean(draft.model) && !models.includes(draft.model)
  );
  const manual = custom || models.length === 0;
  const levels = (model: string) =>
    draft.provider === "ollama-cloud"
      ? (library.settings.reasoningLevels?.[model] ?? [])
      : [];
  const options = levels(draft.model);
  const choose = (model: string) => {
    setCustom(model === "*");
    edit({
      ...draft,
      model: model === "*" ? "" : model,
      reasoning: levels(model)[0],
    });
  };
  return (
    <>
      {models.length > 0 && (
        <label>
          モデル
          <Select
            value={manual ? "*" : draft.model}
            onChange={(e) => choose(e.target.value)}
          >
            <option disabled value="">
              選択してください
            </option>
            {models.map((model) => (
              <option value={model} key={model}>
                {model}
              </option>
            ))}
            {draft.provider !== "plamo" && (
              <option value="*">その他（ID を入力）</option>
            )}
          </Select>
        </label>
      )}
      <ThinkingField draft={draft} edit={edit} options={options} />
      {manual && (
        <>
          <label>
            モデル ID
            <input
              value={draft.model}
              autoCapitalize="none"
              spellCheck={false}
              maxLength={160}
              onChange={(e) =>
                edit({
                  ...draft,
                  model: e.target.value,
                  reasoning: levels(e.target.value)[0],
                })
              }
            />
          </label>
          <ModelNote provider={draft.provider} />
        </>
      )}
    </>
  );
}
function ModelFields({
  draft,
  edit,
  providers,
  decision,
}: {
  draft: AIProfile;
  edit: Options["edit"];
  providers: string[];
  decision: boolean;
}) {
  if (decision) {
    return (
      <>
        <p>記事の選別 · Ollama Cloud</p>
        <label>
          モデル
          <Select
            value={draft.model}
            onChange={(e) => edit({ ...draft, model: e.target.value })}
          >
            <option value="clef-2:cloud">Clef 2</option>
            <option value="clef:cloud">Clef</option>
          </Select>
        </label>
      </>
    );
  }
  return (
    <>
      <label>
        プロバイダー
        <Select
          value={draft.provider}
          onChange={(e) =>
            edit({
              ...draft,
              provider: e.target.value,
              model: "",
              reasoning: undefined,
            })
          }
        >
          {!providers.includes(draft.provider) && (
            <option value={draft.provider} disabled>
              {draft.provider ? "利用不可" : "選択してください"}
            </option>
          )}
          {providers.map((id) => (
            <option key={id} value={id}>
              {providerLabel(id)}
            </option>
          ))}
        </Select>
      </label>
      {providers.includes(draft.provider) ? (
        <TextModel draft={draft} edit={edit} key={draft.provider} />
      ) : (
        <label>
          モデル
          <Select disabled>
            <option>選択してください</option>
          </Select>
        </label>
      )}
    </>
  );
}
function AddDecision({ edit }: { edit: Options["edit"] }) {
  const { library } = useReader();
  if (!library.settings.providers.includes("ollama-cloud")) {
    return <p>サーバーで Ollama Cloud に接続すると Clef 2 を選べます。</p>;
  }
  return (
    <button
      className="row ai-new"
      type="button"
      onClick={() =>
        edit({
          id: "",
          provider: "ollama-cloud",
          name: "Clef 2",
          model: "clef-2:cloud",
        })
      }
    >
      <span>
        <Plus size={18} />
        Clef で選別する
      </span>
      <small>Ollama Cloud</small>
    </button>
  );
}

function selectionEditor(usage: AIUse | undefined, ai: AIConfig, id: string) {
  return (
    usage === "selection" ||
    decisionModels.has(ai.profiles.find((p) => p.id === id)?.model ?? "")
  );
}
