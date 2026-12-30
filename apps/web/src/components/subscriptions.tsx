import { Bookmark, Download, Link2, RefreshCw, Rss, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { folderNames, sourceOp, safeUrl } from "../lib/library";
import type { Article, Source } from "../lib/library";
import { profileFor, providerLabel } from "../lib/provider";
import { enqueue, request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { wikiArchive } from "../lib/wiki-archive";
import { download, Sheet, useAction } from "./common";
import { Action, IconButton } from "./ui/controls";

interface Candidate {
  title: string;
  url: string;
  headlines?: string[];
}
interface Discovery {
  links: Candidate[];
  feeds: Candidate[];
}
interface AddProps {
  source?: Source;
  later?: boolean;
  from?: Article;
}
function useInitialUrl({ source, later, from }: AddProps) {
  const { preview, library } = useReader();
  return (
    from?.url ??
    source?.url ??
    (later && preview ? (library.articles[0]?.url ?? "") : "")
  );
}

function useDiscovery({ source, later, from }: AddProps) {
  const { library, navigate, notify } = useReader();
  const { busy, run, notice, clearError } = useAction();
  const [url, setUrl] = useState(useInitialUrl({ source, later, from }));
  const [folder, setFolder] = useState(source?.folder ?? "");
  const [render, setRender] = useState(source?.render ?? false);
  const [found, setFound] = useState<Discovery>();
  const [feed, setFeed] = useState("");
  const [examples, setExamples] = useState<string[]>([]);
  const [preview, setPreview] = useState<Candidate[]>();
  const previewLinks = () =>
    run(async () => {
      const result = await request<{ links: Candidate[] }>("preview", {
        url: url.trim(),
        render,
        examples,
      });
      setPreview(result.links);
    });
  function reset() {
    clearError();
    setPreview(undefined);
    setFound(undefined);
    setFeed("");
    setExamples([]);
  }
  function discover(query?: string) {
    return run(async () => {
      reset();
      const result = query
        ? await request<Discovery>("podcast-search", { query })
        : await request<Discovery>("discover", {
            url: url.trim(),
            fromArticleId: from?.id,
            render,
          });
      setFound(result);
      setFeed(result.feeds[0]?.url ?? "");
    });
  }
  function subscribe() {
    return run(async () => {
      const result = await request<Source>("subscribe", {
        url: feed || url.trim(),
        folder: folder.trim(),
        render: !feed && render,
        examples: feed ? undefined : examples,
        sourceId: source?.id,
        fromArticleId: from?.id,
      });
      await sync();
      navigate({ view: "source", filter: result.id, item: from?.id });
      notify(source ? "抽出ルールを更新しました" : "購読を追加しました");
    });
  }
  return {
    url,
    setUrl,
    folder,
    setFolder,
    render,
    setRender,
    found,
    feed,
    setFeed,
    examples,
    setExamples,
    preview,
    setPreview,
    previewLinks,
    reset,
    clearError,
    discover,
    subscribe,
    busy,
    notice,
    navigate,
    notify,
    library,
    run,
    source,
  };
}
type Selection = ReturnType<typeof useDiscovery>;
function Choices({ selection }: { selection: Selection }) {
  const {
    found,
    feed,
    examples,
    setExamples,
    preview,
    setPreview,
    previewLinks,
    busy,
    render,
  } = selection;
  const choices = [
    ...new Map(found?.links.map((item) => [item.url, item])).values(),
  ];
  const toggle = (value: string) =>
    setExamples((prev) =>
      prev.includes(value)
        ? prev.filter((row) => row !== value)
        : [...prev, value]
    );
  if (!found) {
    return null;
  }
  return (
    <>
      <FeedOptions
        feeds={found.feeds}
        selection={selection}
        alternatives={choices.length >= 2}
      />
      {!feed && choices.length >= 2 && (
        <>
          <h3>同じ並びから記事を 2 つ選択</h3>
          <p className="hint">
            選んだリンクを基に、次回から新しい記事を抽出します。
          </p>
          <div className="scroll-box">
            {choices.map((item) => (
              <label className="check" key={item.url}>
                <input
                  type="checkbox"
                  checked={examples.includes(item.url)}
                  disabled={
                    examples.length === 2 && !examples.includes(item.url)
                  }
                  onChange={() => {
                    toggle(item.url);
                    setPreview(undefined);
                  }}
                />
                <span>
                  {item.title}
                  <small>{item.url}</small>
                </span>
              </label>
            ))}
          </div>
          <Action
            disabled={busy || examples.length !== 2}
            onClick={previewLinks}
          >
            抽出結果を試し読み
          </Action>
          {preview && (
            <div className="scroll-box">
              <h3>抽出した記事（{preview.length}）</h3>
              {preview.slice(0, 10).map((link) => (
                <p key={link.url}>{link.title}</p>
              ))}
            </div>
          )}
        </>
      )}
      {!feed && choices.length < 2 ? (
        <p className="hint">
          記事リンクが 2 件以上ある一覧を指定してください。
          {!render &&
            "動的なページでは JavaScript を有効にして再検索できます。"}
        </p>
      ) : (
        <Subscribe selection={selection} />
      )}
    </>
  );
}
function Subscribe({ selection }: { selection: Selection }) {
  const { folder, setFolder, library, busy, feed, preview, subscribe, source } =
    selection;
  return (
    <>
      <label>
        フォルダ
        <input
          value={folder}
          list="folders"
          maxLength={200}
          onChange={(event) => setFolder(event.target.value)}
        />
      </label>
      <datalist id="folders">
        {Array.from(new Set(library.sources.flatMap(folderNames)), (name) => (
          <option value={name} key={name}>
            {name}
          </option>
        ))}
      </datalist>
      <div className="actions">
        <Action
          primary
          disabled={busy || (!feed && !preview?.length)}
          onClick={subscribe}
        >
          <Rss />
          {source ? "更新する" : "購読する"}
        </Action>
      </div>
    </>
  );
}
function ImportOpml({ selection }: { selection: Selection }) {
  const { busy, run, navigate, notify } = selection;
  return (
    <details>
      <summary>OPML でまとめて登録</summary>
      <label>
        OPML ファイル
        <input
          type="file"
          accept=".opml,.xml"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void run(async () => {
                const result = await request<{
                  count: number;
                  failed: number;
                }>("opml", { xml: await file.text() });
                await sync();
                navigate({ view: "all" });
                notify(`登録 ${result.count} 件、失敗 ${result.failed} 件`);
              });
            }
          }}
        />
      </label>
    </details>
  );
}

function AddTabs({
  later,
  change,
  busy,
}: {
  later: boolean;
  change: (value: boolean) => void;
  busy: boolean;
}) {
  return (
    <div role="tablist" className="add-tabs" aria-label="追加方法">
      {[true, false].map((save) => (
        <button
          key={String(save)}
          type="button"
          role="tab"
          disabled={busy}
          aria-controls="add-panel"
          aria-selected={later === save}
          tabIndex={later === save ? 0 : -1}
          onClick={() => change(save)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
              event.preventDefault();
              const tabs =
                event.currentTarget.parentElement?.querySelectorAll("button");
              tabs?.[save ? 1 : 0]?.focus();
              change(!save);
            }
          }}
        >
          {save ? <Bookmark /> : <Rss />}
          {save ? "あとで読む" : "購読"}
        </button>
      ))}
    </div>
  );
}

function UrlField({
  selection,
  later,
}: {
  selection: Selection;
  later: boolean;
}) {
  const { url, setUrl, reset, busy } = selection;
  function change(value: string) {
    setUrl(value);
    reset();
  }
  return (
    <div className="add-url">
      <label htmlFor="add-url">
        {later ? "記事の URL" : "サイトまたはフィードの URL"}
      </label>
      <div>
        <Link2 />
        <input
          id="add-url"
          type="url"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          placeholder="https://"
          required
          maxLength={later ? 2048 : 4096}
          value={url}
          disabled={busy}
          onChange={(e) => change(e.target.value)}
        />
        {url && (
          <IconButton
            label="URL を消去"
            disabled={busy}
            onClick={() => {
              change("");
              document.querySelector<HTMLInputElement>("#add-url")?.focus();
            }}
          >
            <X />
          </IconButton>
        )}
      </div>
    </div>
  );
}

function summaryProvider(library: Selection["library"]) {
  const provider =
    library.settings.later?.provider &&
    (profileFor(library.settings, "laterSummary")?.provider ??
      library.settings.later.provider);
  return provider;
}
function SavePage({ selection }: { selection: Selection }) {
  const { preview } = useReader();
  const { busy, library, url } = selection;
  const provider = summaryProvider(library);
  return (
    <>
      {preview && <p>デモでは一覧にある記事の URL だけを使えます。</p>}
      {provider && (
        <p>
          要点を作成するため、本文の抜粋を {providerLabel(provider)}{" "}
          に送ります。
        </p>
      )}
      {url.trim().length > 2048 && (
        <p>記事の URL は 2,048 文字以内で入力してください。</p>
      )}
      <Action
        primary
        type="submit"
        disabled={busy || !safeUrl(url) || url.trim().length > 2048}
      >
        {busy ? "取得中…" : "あとで読むに追加"}
      </Action>
    </>
  );
}

function FindFeed({ selection }: { selection: Selection }) {
  const { render, setRender, reset, found, busy, url } = selection;
  const choices = found && (found.feeds.length > 0 || found.links.length >= 2);
  return (
    <>
      <details>
        <summary>{render ? "詳細設定 · JavaScript オン" : "詳細設定"}</summary>
        <label className="check">
          <input
            type="checkbox"
            checked={render}
            disabled={busy}
            onChange={(event) => {
              setRender(event.target.checked);
              reset();
            }}
          />
          JavaScript で記事を表示するサイト
        </label>
        <p className="hint">
          ログインや秘密の URL が不要な公開ページだけを指定してください。
        </p>
      </details>
      {!choices && (
        <Action type="submit" primary disabled={busy || !safeUrl(url)}>
          {busy ? "確認中…" : "フィードを探す"}
        </Action>
      )}
    </>
  );
}

function ShowSearch({ selection }: { selection: Selection }) {
  const [term, setTerm] = useState("");
  const { busy, discover, reset } = selection;
  return (
    <details onToggle={() => reset()}>
      <summary>ポッドキャストを探す</summary>
      <form
        className="add-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (term.trim()) {
            void discover(term.trim());
          }
        }}
      >
        <label>
          番組名
          <input
            type="search"
            value={term}
            disabled={busy}
            maxLength={100}
            onChange={(e) => {
              reset();
              setTerm(e.target.value);
            }}
          />
        </label>
        <Action type="submit" disabled={!term.trim() || busy}>
          Apple Podcasts で検索
        </Action>
      </form>
    </details>
  );
}
function creatingFeed({ later, source }: AddProps) {
  return !later && !source;
}
function canDiscover(found?: Discovery) {
  return !found?.feeds.length && (found?.links.length ?? 0) < 2;
}
export function JoinFeed({ from }: { from: Article }) {
  const selection = useDiscovery({ from });
  const { discover, notice } = selection;
  const started = useRef(false);
  useEffect(() => {
    if (from && !started.current) {
      started.current = true;
      void discover();
    }
  }, [from, discover]);
  return (
    <Sheet title="購読先を選ぶ">
      <p>「{from.title}」を選んだ購読先にまとめます。</p>
      <form
        className="add-form"
        onSubmit={(event) => {
          event.preventDefault();
          void discover();
        }}
      >
        <UrlField selection={selection} later={false} />
        <FindFeed selection={selection} />
      </form>
      <Choices selection={selection} />
      {notice}
      <ShowSearch selection={selection} />
    </Sheet>
  );
}
export function Discover({ source, later: initialLater = false }: AddProps) {
  const [later, setLater] = useState(initialLater);
  const addingFeed = creatingFeed({ later, source });
  const [saveNote, setSaveNote] = useState("");
  const selection = useDiscovery({ source, later });
  const { busy, url, run, navigate, discover, notice, found } = selection;
  function submit() {
    if (later) {
      return run(async () => {
        const saved = await request<Article>("later", {
          url: url.trim(),
          saveNote: saveNote.trim() || undefined,
        });
        await sync();
        navigate({ view: "saved", item: saved.id });
      });
    }
    if (canDiscover(found)) {
      return discover();
    }
  }
  const title = source ? "抽出ルールを再設定" : "URL を追加";
  return (
    <Sheet title={title}>
      {!source && (
        <AddTabs
          later={later}
          busy={busy}
          change={(value) => {
            selection.clearError();
            setLater(value);
          }}
        />
      )}
      <div
        id="add-panel"
        role={source ? undefined : "tabpanel"}
        aria-label={later ? "あとで読む" : "購読"}
      >
        <form
          className="add-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <UrlField selection={selection} later={later} />
          {later ? (
            <>
              <label>
                保存メモ（任意）
                <textarea
                  rows={2}
                  placeholder="どこで、何が気になった？"
                  maxLength={1000}
                  disabled={busy}
                  value={saveNote}
                  onChange={(e) => setSaveNote(e.target.value)}
                />
              </label>
              <SavePage selection={selection} />
            </>
          ) : (
            <FindFeed selection={selection} />
          )}
        </form>
        {addingFeed && <ShowSearch selection={selection} />}
        {!later && <Choices selection={selection} />}
        {notice}
        {addingFeed && <ImportOpml selection={selection} />}
      </div>
    </Sheet>
  );
}
export function SourceSettings({ source }: { source: Source }) {
  const { library, open, navigate, notify } = useReader();
  const latest = library.sources.find((row) => row.id === source.id) ?? source;
  const { busy, notice, run } = useAction();
  const initialFolders = folderNames(source).join("\n");
  const [folder, setFolder] = useState(initialFolders);
  const folders = [
    ...new Set(
      folder
        .split("\n")
        .map((path) => path.trim())
        .filter(Boolean)
    ),
  ];
  const [muted, setMuted] = useState(source.muted);
  const [blocked, setBlocked] = useState(source.blocked);
  const save = async () => {
    const operations = [];
    if (folder !== initialFolders) {
      if (folders.length > 50 || folders.some((path) => path.length > 300)) {
        notify("フォルダは50件まで、1件300文字以内です");
        return;
      }
      operations.push(sourceOp(source, { field: "folder", value: folders }));
    }
    if (muted !== source.muted) {
      operations.push(sourceOp(source, { field: "sourceMuted", value: muted }));
    }
    if (blocked !== source.blocked) {
      operations.push(sourceOp(source, { field: "blocked", value: blocked }));
    }
    await enqueue(operations);
    open();
  };
  return (
    <Sheet title="購読元を管理">
      <h3>{source.title}</h3>
      <small>{source.url}</small>
      <p>{latest.status}</p>
      <div className="actions">
        <Action
          disabled={busy}
          onClick={() =>
            run(async () => {
              await request("refresh", { id: source.id });
              await sync();
              notify("更新しました");
            })
          }
        >
          <RefreshCw />
          今すぐ更新
        </Action>
        <Action onClick={() => open({ kind: "add", source: latest })}>
          再設定
        </Action>
      </div>
      <label>
        フォルダ（1行に1つ）
        <textarea
          rows={3}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={muted}
          onChange={(event) => setMuted(event.target.checked)}
        />
        ミュート
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={blocked}
          onChange={(event) => setBlocked(event.target.checked)}
        />
        この購読元からの外部送信を禁止
      </label>
      {notice}
      <div className="actions spread">
        <button
          type="button"
          className="danger"
          onClick={async () => {
            if (confirm("このサイトの巡回を停止しますか？")) {
              await enqueue(
                sourceOp(source, { field: "unsubscribe", value: true })
              );
              navigate({ view: "all" });
            }
          }}
        >
          購読を停止
        </button>
        <Action primary onClick={save}>
          保存
        </Action>
      </div>
    </Sheet>
  );
}
export function Archive() {
  const { run, busy, notice } = useAction();
  return (
    <>
      <div className="actions">
        <Action
          disabled={busy}
          onClick={() =>
            run(async () =>
              download(
                "yomu.opml",
                new Blob([await request<string>("opml")], { type: "text/xml" })
              )
            )
          }
        >
          <Download />
          購読先（OPML）
        </Action>
        <Action
          disabled={busy}
          onClick={() =>
            run(async () => {
              const { files } = await request<{
                files: Record<string, string>;
              }>("export");
              download("yomu-wiki.zip", await wikiArchive(files));
            })
          }
        >
          <Download />
          Wiki（ZIP）
        </Action>
      </div>
      {notice}
    </>
  );
}

function FeedOptions({
  feeds,
  selection,
  alternatives,
}: {
  feeds: Candidate[];
  selection: Selection;
  alternatives: boolean;
}) {
  const { feed, setFeed } = selection;
  return (
    feeds.length > 0 && (
      <fieldset>
        <legend>フィード</legend>
        {feeds.map((item) => (
          <label className="check" key={item.url}>
            <input
              type="radio"
              name="feed"
              checked={feed === item.url}
              onChange={() => setFeed(item.url)}
            />
            <span>
              {item.title}
              <small>{item.url}</small>
              {item.headlines?.map((heading, index) => (
                <small key={index}>・{heading}</small>
              ))}
            </span>
          </label>
        ))}
        {alternatives && (
          <label className="check">
            <input
              type="radio"
              name="feed"
              checked={!feed}
              onChange={() => setFeed("")}
            />
            記事リンクから登録
          </label>
        )}
      </fieldset>
    )
  );
}
