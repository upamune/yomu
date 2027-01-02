import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Mail, Plus, Rss, Webhook, X } from "lucide-react";
import { useState } from "react";

import { Select } from "@/components/ui/select";

import { dateLabel, folderNames } from "../lib/library";
import type { Route } from "../lib/library";
import { request, sync } from "../lib/session";
import { issueTitle, useReader } from "../lib/view";
import { Blank, ResultImage, Sheet, useAction } from "./common";
import { Action, IconButton } from "./ui/controls";

function Channel({
  value,
  onChange,
  mail = false,
}: {
  value: Route;
  onChange: (value: Route) => void;
  mail?: boolean;
}) {
  return (
    <fieldset>
      <legend>
        {mail ? <Mail /> : <Webhook />}
        {mail ? "メール" : "Webhook"}
      </legend>
      <label className="check">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(event) =>
            onChange({ ...value, enabled: event.target.checked })
          }
        />
        サーバーに登録した{mail ? "本人のメールアドレス" : "受信 URL"}へ送信
      </label>
      <div className="columns">
        <label>
          タイミング
          <Select
            value={value.mode}
            onChange={(event) =>
              onChange({
                ...value,
                mode: event.target.value === "instant" ? "instant" : "edition",
              })
            }
          >
            <option value="instant">新着ごと</option>
            <option value="edition">定時便</option>
          </Select>
        </label>
        <label>
          対象
          <Select
            value={value.filter}
            onChange={(event) => {
              const key = event.target.value;
              if (key === "stars" || key === "picks" || key === "all") {
                onChange({ ...value, filter: key });
              }
            }}
          >
            <option value="all">すべて</option>
            <option value="stars">スターのみ</option>
            <option value="picks">スターと強調</option>
          </Select>
        </label>
      </div>
    </fieldset>
  );
}
const statuses: Record<string, string> = {
  accepted: "受理済み",
  queued: "待機中",
  sending: "送信中",
  held: "保留",
  failed: "失敗",
};
export function Delivery() {
  const { library, open, notify } = useReader();
  const { busy, run, notice } = useAction();
  const { settings } = library;
  const [days, setDays] = useState(settings.weekdays);
  const [times, setTimes] = useState(settings.times);
  const [time, setTime] = useState("09:00");
  const [zone, setZone] = useState(settings.zone);
  const [email, setEmail] = useState(settings.email);
  const [webhook, setWebhook] = useState(settings.webhook);
  const save = () =>
    run(async () => {
      await request(
        "settings",
        { times, zone, weekdays: days, email, webhook },
        "PUT"
      );
      await sync();
      open();
      notify("配信設定を保存しました");
    });
  return (
    <Sheet title="定時便と外部配信">
      <label>
        タイムゾーン
        <input
          value={zone}
          list="zones"
          maxLength={100}
          onChange={(event) => setZone(event.target.value)}
        />
      </label>
      <datalist id="zones">
        {Intl.supportedValuesOf("timeZone").map((item) => (
          <option value={item} key={item}>
            {item}
          </option>
        ))}
      </datalist>
      <Weekdays days={days} setDays={setDays} />
      <div className="chips">
        {times.map((value) => (
          <button
            type="button"
            key={value}
            aria-label={`${value}を削除`}
            onClick={() => setTimes((prev) => prev.filter((t) => t !== value))}
          >
            {value}
            <X />
          </button>
        ))}
      </div>
      <div className="inline">
        <input
          type="time"
          aria-label="追加する時刻"
          value={time}
          onChange={(event) => setTime(event.target.value)}
        />
        <IconButton
          label="時刻を追加"
          onClick={() => setTimes([...times, time].toSorted())}
          disabled={!time || times.includes(time) || times.length >= 48}
        >
          <Plus />
        </IconButton>
      </div>
      {(!times.length || !days.length) && (
        <p className="hint">
          定時便を停止します。再開には曜日と時刻を指定してください。
        </p>
      )}
      <Channel mail value={email} onChange={setEmail} />
      <Channel value={webhook} onChange={setWebhook} />
      {notice}
      <div className="actions">
        <Action primary disabled={busy || !zone} onClick={save}>
          配信設定を保存
        </Action>
      </div>
      <details>
        <summary>配信履歴（{library.deliveries.length}）</summary>
        {library.deliveries
          .toSorted((a, b) => b.at - a.at)
          .map((row) => (
            <div key={row.id} className="row stacked">
              <small>
                {dateLabel(row.at)} · {row.channel} ·{" "}
                {statuses[row.status] ?? row.status}
              </small>
              <span>{row.title}</span>
              {["held", "failed"].includes(row.status) && (
                <Action
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        !confirm(
                          "受信済みの場合、重複して届くことがあります。この配信を再送しますか？"
                        )
                      ) {
                        return;
                      }
                      await request("retry", { id: row.id });
                      await sync();
                    })
                  }
                >
                  再送
                </Action>
              )}
            </div>
          ))}
      </details>
      <Series />
      <PersonalRss issues />
    </Sheet>
  );
}
function IssueRow({
  issue,
}: {
  issue: ReturnType<typeof useReader>["library"]["issues"][number];
}) {
  const { articlesById, navigate } = useReader();
  const matches = issue.items.flatMap((item) => {
    const article = articlesById.get(item.articleId);
    return article?.revision === item.revision ? [article] : [];
  });
  const sources = [...new Set(matches.map((a) => a.source))]
    .slice(0, 3)
    .join(" · ");
  return (
    <button
      type="button"
      className="result-open issue-preview"
      onClick={() => navigate({ view: "issue", filter: issue.id })}
    >
      <span>
        <small>
          {issue.title !== "定時便" && `${issue.title} · `}
          {dateLabel(issue.at)} · {issue.items.length} 件
        </small>
        <strong>{issueTitle(issue)}</strong>
        <small>{sources || issue.summary || issue.items[1]?.title}</small>
      </span>
      <ResultImage article={matches.find((a) => a.image)} />
      <ChevronRight />
    </button>
  );
}

export function Issues() {
  const { library, open } = useReader();
  return (
    <Sheet title="定時便">
      <p>設定した時刻に、購読先の新着をまとめてお届けします。</p>
      {library.issues.length === 0 && <Blank title="まだ号はありません" />}
      {library.issues
        .toSorted((a, b) => b.at - a.at)
        .map((issue) => (
          <IssueRow key={issue.id} issue={issue} />
        ))}
      <div className="actions">
        <Action onClick={() => open({ kind: "delivery" })}>配信設定</Action>
      </div>
    </Sheet>
  );
}
export function PersonalRss({
  issues = false,
  query,
}: {
  issues?: boolean;
  query?: string;
}) {
  const { busy, notice, run } = useAction();
  const [url, setUrl] = useState("");
  return (
    <details>
      <summary>個人用 RSS</summary>
      <p className="hint">
        この URL を知っている人は記事を読めます。他の人に共有しないでください。
      </p>
      {url ? (
        <input
          readOnly
          value={url}
          aria-label="個人用 RSS の URL"
          onFocus={(event) => event.target.select()}
        />
      ) : (
        <Action
          disabled={busy}
          onClick={() =>
            run(async () => {
              const { path } = await request<{ path: string }>("rss", {
                issues,
                query,
              });
              setUrl(new URL(path, location.origin).href);
            })
          }
        >
          <Rss />
          {issues ? "定時便" : "この検索"}の URL を発行
        </Action>
      )}
      {notice}
    </details>
  );
}

interface SeriesEntry {
  id: string;
  query: string;
  title: string;
  kind: "new" | "saved";
  times: string[];
  weekdays: number[];
  zone: string;
  folder?: string;
}
function Series() {
  const { library } = useReader();
  const { busy, run, notice } = useAction();
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState("");
  const [kind, setKind] = useState("new");
  const [zone, setZone] = useState(library.settings.zone);
  const [times, setTimes] = useState("09:00");
  const [days, setDays] = useState([0]);
  const [expanded, setExpanded] = useState(false);
  const series = useQuery({
    queryKey: ["series"],
    enabled: expanded,
    queryFn: () => request<{ series: SeriesEntry[] }>("series"),
  });
  const remove = (row: SeriesEntry) =>
    run(async () => {
      if (!confirm(`「${row.title}」の発行を停止しますか？`)) {
        return;
      }
      await request("series/remove", { id: row.id });
      await series.refetch();
    });
  const add = () =>
    run(async () => {
      const unique = [...new Set(times.trim().split(/[,、\s]+/u))];
      await request("series", {
        title,
        query,
        folder: folder || undefined,
        kind,
        times: unique,
        weekdays: days,
        zone,
      });
      setTitle("");
      await series.refetch();
    });
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>条件別の定時便</summary>
      {series.isError && <p className="danger">定時便を取得できません。</p>}
      {series.data?.series.map((row) => (
        <div className="row" key={row.id}>
          <span>
            {row.title}
            <br />
            <small>
              {row.zone} ·{" "}
              {row.weekdays.map((day) => "日月火水木金土"[day]).join("")}{" "}
              {row.times.join(" / ")}
            </small>
          </span>
          <IconButton
            label={`${row.title}を停止`}
            onClick={() => remove(row)}
            disabled={busy}
          >
            <X />
          </IconButton>
        </div>
      ))}
      <label>
        定時便の名前
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={150}
        />
      </label>
      <label>
        収集する対象
        <Select value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="new">新着記事</option>
          <option value="saved">あとで読むに追加した記事</option>
        </Select>
      </label>
      <label>
        対象フォルダ
        <Select
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
        >
          <option value="">すべて</option>
          {Array.from(new Set(library.sources.flatMap(folderNames)), (name) => (
            <option key={name}>{name}</option>
          ))}
        </Select>
      </label>
      <label>
        検索語（任意）
        <input
          list="saved-searches"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={500}
        />
      </label>
      <datalist id="saved-searches">
        {library.settings.searches.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </datalist>
      <label>
        配信する地域
        <input
          list="zones"
          value={zone}
          onChange={(event) => setZone(event.target.value)}
          maxLength={100}
        />
      </label>
      <Weekdays days={days} setDays={setDays} />
      <label>
        時刻（カンマ区切り）
        <input
          value={times}
          placeholder="07:30,12:15"
          onChange={(event) => setTimes(event.target.value)}
        />
      </label>
      <p className="hint">
        登録後に届いた記事が対象です。メールや Webhook
        を有効にすると、上の配信設定がこの便にも適用されます。
      </p>
      {notice}
      <Action
        onClick={add}
        disabled={
          busy || !title.trim() || !times.trim() || !zone || !days.length
        }
      >
        定時便を追加
      </Action>
    </details>
  );
}

function Weekdays({
  days,
  setDays,
}: {
  days: number[];
  setDays: React.Dispatch<React.SetStateAction<number[]>>;
}) {
  return (
    <div className="chips">
      {Array.from("日月火水木金土", (day, i) => (
        <button
          type="button"
          key={day}
          aria-pressed={days.includes(i)}
          onClick={() =>
            setDays((prev) =>
              prev.includes(i)
                ? prev.filter((n) => n !== i)
                : [...prev, i].toSorted()
            )
          }
        >
          {day}
        </button>
      ))}
    </div>
  );
}
