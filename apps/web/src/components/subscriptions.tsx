import { Download, RefreshCw, Rss } from "lucide-react";
import { useState } from "react";

import { folderNames, op, safeUrl } from "../lib/library";
import type { Source } from "../lib/library";
import { enqueue, request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { download, Sheet, useAction } from "./common";
import { Action } from "./ui/controls";

interface Candidate {
  title: string;
  url: string;
  headlines?: string[];
}
interface Discovery {
  links: Candidate[];
  feeds: Candidate[];
}
function useDiscovery({ source }: { source?: Source }) {
  const { library, navigate, notify } = useReader();
  const { busy, run, notice } = useAction();
  const [url, setUrl] = useState(source?.url ?? "");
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
    setPreview(undefined);
    setFound(undefined);
    setFeed("");
    setExamples([]);
  }
  function discover() {
    return run(async () => {
      reset();
      const result = await request<Discovery>("discover", {
        url: url.trim(),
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
      });
      await sync();
      navigate({ view: "source", filter: result.id });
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
export function Discover({ source }: { source?: Source }) {
  const selection = useDiscovery({ source });
  const {
    busy,
    notice,
    url,
    setUrl,
    render,
    setRender,
    reset,
    found,
    discover,
    run,
    navigate,
    notify,
  } = selection;
  return (
    <Sheet title={source ? "抽出ルールを再設定" : "購読を追加"}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void discover();
        }}
      >
        <label>
          サイトまたはフィードの URL
          <input
            type="url"
            value={url}
            placeholder="https://example.org"
            required
            maxLength={4096}
            onChange={(event) => {
              setUrl(event.target.value);
              reset();
            }}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={render}
            onChange={(event) => {
              setRender(event.target.checked);
              reset();
            }}
          />
          JavaScript で記事を表示するサイト
        </label>
        {render && (
          <p className="hint">
            ログインや秘密の URL が不要な公開ページだけを指定してください。
          </p>
        )}
        <div className="actions">
          <Action
            type="submit"
            primary={!found}
            disabled={busy || !safeUrl(url)}
          >
            {busy ? "確認中…" : "記事を探す"}
          </Action>
        </div>
      </form>
      <Choices selection={selection} />
      {notice}
      {!source && (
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
      )}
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
      operations.push(op(source, "folder", folders));
    }
    if (muted !== source.muted) {
      operations.push(op(source, "sourceMuted", muted));
    }
    if (blocked !== source.blocked) {
      operations.push(op(source, "blocked", blocked));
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
              await enqueue(op(source, "unsubscribe", true));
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
              const { strToU8, zipSync } = await import("fflate");
              const values = Object.entries(files)
                .filter(
                  ([name]) => !/^[/\\]|(?:^|[/\\])\.\.(?:[/\\]|$)/u.test(name)
                )
                .map(([name, content]) => [name, strToU8(content)]);
              download(
                "yomu-wiki.zip",
                new Blob(
                  [Uint8Array.from(zipSync(Object.fromEntries(values)))],
                  { type: "application/zip" }
                )
              );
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
