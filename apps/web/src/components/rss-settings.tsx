import { useState } from "react";

import { Select } from "@/components/ui/select";

import type { Settings } from "../lib/library";
import { folderNames, title } from "../lib/library";
import { generalProviders, profileFor, providerLabel } from "../lib/provider";
import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { useAction } from "./common";
import { Action } from "./ui/controls";

type Options = NonNullable<Settings["rss"]>;
interface Target {
  id: string;
  label: string;
  folder?: string;
  inherited?: boolean;
}

function Targets({
  heading,
  rows,
  selected,
  update,
  query,
}: {
  heading: string;
  rows: Target[];
  selected: string[];
  update: (ids: string[]) => void;
  query: string;
}) {
  const picked = new Set(selected);
  const visible = rows.filter((row) => row.label.toLowerCase().includes(query));
  if (!visible.length) {
    return null;
  }
  return (
    <section className="rss-targets">
      <h3>{heading}</h3>
      {visible.map(({ id, label, folder: rowFolder, inherited }) => (
        <label key={id} className="check">
          <input
            type="checkbox"
            checked={inherited || picked.has(id)}
            disabled={inherited}
            aria-label={label}
            title={inherited ? "フォルダで選択済み" : undefined}
            onChange={(e) =>
              update(
                e.target.checked
                  ? [...selected, id]
                  : selected.filter((value) => value !== id)
              )
            }
          />
          <span>
            {label}
            {rowFolder && <small>{rowFolder}</small>}
          </span>
        </label>
      ))}
    </section>
  );
}

function Scope({
  options,
  change,
}: {
  options: Options;
  change: (value: Options) => void;
}) {
  const { library } = useReader();
  const [query, setQuery] = useState("");
  const groups = new Set(options.folders);
  const feeds = library.sources.filter(
    (s) =>
      !s.single && !s.blocked && s.status !== "停止" && !s.url.includes("…")
  );
  const folders = [...new Set([...feeds.flatMap(folderNames), ...groups])]
    .toSorted()
    .map((name) => ({ id: name, label: name }));
  const rows = feeds.map((s) => ({
    id: s.id,
    label: title(s.title),
    folder: folderNames(s).join(" · "),
    inherited: folderNames(s).some((name) => groups.has(name)),
  }));
  const filter = query.trim().toLowerCase();
  if (!rows.length) {
    return (
      <p>
        自動生成できる配信元がありません。購読と AI
        の送信許可を確認してください。
      </p>
    );
  }
  return (
    <div className="rss-scope">
      {feeds.length > 8 && (
        <input
          type="search"
          aria-label="配信元を検索"
          placeholder="配信元を検索"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <Targets
        heading="フォルダ"
        rows={folders}
        selected={options.folders}
        update={(values) => change({ ...options, folders: values })}
        query={filter}
      />
      <Targets
        heading="フィード"
        rows={rows}
        selected={options.feeds}
        update={(values) => change({ ...options, feeds: values })}
        query={filter}
      />
      {filter &&
        ![...folders, ...rows].some((r) =>
          r.label.toLowerCase().includes(filter)
        ) && <p>該当する配信元はありません。</p>}
    </div>
  );
}

function invalidSelection(
  { provider, feeds, folders }: Options,
  providers: string[]
) {
  return (
    Boolean(provider) &&
    (!providers.includes(provider) || !(feeds.length || folders.length))
  );
}

export function RssSettings({ onSaved }: { onSaved: () => void }) {
  const { library, notify, preview } = useReader();
  const { rss } = library.settings;
  const providers = generalProviders(library.settings);
  const [options, setOptions] = useState<Options>(
    rss ?? { provider: "", folders: [], feeds: [] }
  );
  const [unread, setUnread] = useState(false);
  const { busy, run, notice } = useAction();
  const { provider } = options;
  const enabled = Boolean(provider);
  const invalid = invalidSelection(options, providers);
  const save = () =>
    run(async () => {
      await request(
        "settings",
        { rss: options, prepareUnread: enabled && unread },
        "PUT"
      );
      await sync();
      onSaved();
      notify("RSS の設定を保存しました");
    });
  return (
    <div className="later-form rss-form">
      <p>
        あとで読むに追加しなくても、新着記事の日本語要約と訳文を用意します。
      </p>
      <RssDestination options={options} setOptions={setOptions} />
      {providers.length === 0 && (
        <p>サーバーで AI の接続先を有効にしてください。</p>
      )}
      {providers.length > 0 && (
        <>
          <p>
            {preview
              ? "デモでは外部に送信されません。"
              : "オンにすると、選んだ配信元の記事本文を AI に送ります。利用料が発生する場合があります。"}
          </p>
          <Scope options={options} change={setOptions} />
          <label className="check">
            <input
              type="checkbox"
              disabled={!enabled}
              checked={enabled && unread}
              onChange={(e) => setUnread(e.target.checked)}
            />
            今ある未読記事も対象にする
          </label>
        </>
      )}
      {notice}
      <Action primary disabled={busy || invalid} onClick={save}>
        設定を保存
      </Action>
    </div>
  );
}

function RssDestination({
  options,
  setOptions,
}: {
  options: Options;
  setOptions: (value: Options) => void;
}) {
  const { library } = useReader();
  const { provider } = options;
  const summary = profileFor(library.settings, "rssSummary");
  const translation = profileFor(library.settings, "rssTranslation");
  return (
    <>
      {summary && translation ? (
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(provider)}
            onChange={(e) =>
              setOptions({
                ...options,
                provider: e.target.checked ? summary.provider : "",
              })
            }
          />
          自動生成
        </label>
      ) : (
        <DefaultProvider
          options={options}
          setOptions={setOptions}
          assigned={Boolean(summary || translation)}
        />
      )}
      {summary && (
        <p>
          要約　{summary.name} · {providerLabel(summary.provider)}
        </p>
      )}
      {translation && (
        <p>
          翻訳　{translation.name} · {providerLabel(translation.provider)}
        </p>
      )}
    </>
  );
}

function DefaultProvider({
  options,
  setOptions,
  assigned,
}: {
  options: Options;
  setOptions: (value: Options) => void;
  assigned: boolean;
}) {
  const { library } = useReader();
  const { providers } = library.settings;
  const { provider } = options;
  const enabled = Boolean(provider);
  return (
    <label>
      {assigned ? "デフォルトの AI 接続先" : "AI 接続先"}
      <Select
        value={provider}
        onChange={(e) => setOptions({ ...options, provider: e.target.value })}
      >
        <option value="">オフ</option>
        {enabled && !providers.includes(provider) && (
          <option value={provider} disabled>
            {providerLabel(provider)}（利用不可）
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
