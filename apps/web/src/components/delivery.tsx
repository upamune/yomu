import { Bookmark, Mail, Rss, Webhook } from "lucide-react";
import { useState } from "react";

import { Select } from "@/components/ui/select";

import { dateLabel, op, title } from "../lib/library";
import type {
  Article,
  Issue,
  IssueTopic,
  IssueTopicKind,
  Route,
} from "../lib/library";
import { enqueue, request, sync } from "../lib/session";
import { briefingTitle, useReader } from "../lib/view";
import { Sheet, Stamp, useAction } from "./common";
import { Action } from "./ui/controls";

const topicLabels: Record<IssueTopicKind, string> = {
  lead: "今日の重要ニュース",
  interest: "関心のある話題",
  update: "続報",
  discover: "新しい発見",
};
const issueDateFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
});
function issueDate(at: number) {
  return Number.isFinite(at)
    ? issueDateFormat.format(new Date(at))
    : "日付不明";
}
function deliveryHint(paused: boolean, days: number[]) {
  if (paused) {
    return "配信は停止中です。再開するには時刻と曜日を指定してください。";
  }
  if (!days.length) {
    return "曜日が選ばれていないため、配信は停止します。";
  }
  return "1 日 1 回、この時刻に朝のブリーフィングを発行します。";
}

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
            <option value="edition">朝のブリーフィング</option>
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
  const [time, setTime] = useState(settings.times[0] ?? "07:30");
  const [paused, setPaused] = useState(settings.times.length === 0);
  const [zone, setZone] = useState(settings.zone);
  const [email, setEmail] = useState(settings.email);
  const [webhook, setWebhook] = useState(settings.webhook);
  const save = () =>
    run(async () => {
      await request(
        "settings",
        {
          times: paused || !time ? [] : [time],
          zone,
          weekdays: days,
          email,
          webhook,
        },
        "PUT"
      );
      await sync();
      open();
      notify("配信設定を保存しました");
    });
  return (
    <Sheet title="ブリーフィングと外部配信">
      <p className="hint">
        朝のブリーフィングは、選んだ曜日の設定時刻に未読の記事から作られます。
      </p>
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
      <label className="check">
        <input
          type="checkbox"
          checked={!paused}
          onChange={(event) => {
            const on = event.target.checked;
            setPaused(!on);
            if (on && !time) {
              setTime("07:30");
            }
          }}
        />
        朝のブリーフィングを届ける
      </label>
      <label>
        時刻
        <input
          type="time"
          value={time}
          disabled={paused}
          onChange={(event) => setTime(event.target.value)}
        />
      </label>
      <p className="hint">{deliveryHint(paused, days)}</p>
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
      <PersonalRss issues />
    </Sheet>
  );
}

type OpenSource = (issue: Issue, article: Article) => void;
type SaveArticle = (article: Article) => void;

function AiGuidance({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="briefing-setup">
      <p>
        AI
        の設定で「朝のブリーフィング」のプロファイルを割り当てると、記事の要点をまとめて届けます。
      </p>
      <Action onClick={onOpen}>AI の設定</Action>
    </div>
  );
}

function BriefingEmpty({
  stopped,
  unassigned,
  onAiSettings,
  onDelivery,
}: {
  stopped: boolean;
  unassigned: boolean;
  onAiSettings: () => void;
  onDelivery: () => void;
}) {
  return (
    <div className="briefing briefing-empty">
      <div className="briefing-head">
        <p className="briefing-date">
          {stopped ? "配信は停止中です" : "今日の号はまだありません"}
        </p>
      </div>
      <p className="briefing-overview">
        {stopped
          ? "朝のブリーフィングは停止しています。再開するには、配信設定で時刻と曜日を指定してください。"
          : "新しい未読の記事が届くと、設定した時刻にここへまとまります。"}
      </p>
      {unassigned && <AiGuidance onOpen={onAiSettings} />}
      <div className="actions">
        <Action onClick={onDelivery}>配信設定</Action>
      </div>
    </div>
  );
}

function BriefingMeta({
  issue,
  issues,
  onPick,
}: {
  issue: Issue;
  issues: Issue[];
  onPick: (id: string) => void;
}) {
  return (
    <div className="briefing-meta">
      {issues.length > 1 ? (
        <span className="briefing-switch">
          <Select
            aria-label="日付"
            value={issue.id}
            onChange={(event) => onPick(event.target.value)}
          >
            {issues.map((row) => (
              <option key={row.id} value={row.id}>
                {issueDate(row.at)}
              </option>
            ))}
          </Select>
        </span>
      ) : (
        <time
          className="briefing-date"
          dateTime={
            Number.isFinite(issue.at)
              ? new Date(issue.at).toISOString()
              : undefined
          }
        >
          {issueDate(issue.at)}
        </time>
      )}
      <span className="briefing-count">
        {issue.items.length}件から{issue.topics.length}つの話題
      </span>
    </div>
  );
}

function BriefingHeader({
  issue,
  issues,
  stopped,
  unassigned,
  onPick,
  onAiSettings,
}: {
  issue: Issue;
  issues: Issue[];
  stopped: boolean;
  unassigned: boolean;
  onPick: (id: string) => void;
  onAiSettings: () => void;
}) {
  return (
    <header className="briefing-head">
      <BriefingMeta issue={issue} issues={issues} onPick={onPick} />
      {issue.summary && <p className="briefing-overview">{issue.summary}</p>}
      {!issue.generated &&
        (unassigned ? (
          <AiGuidance onOpen={onAiSettings} />
        ) : (
          <p className="hint">
            AI
            による要約は生成されていません。見出しと記事から話題をまとめています。
          </p>
        ))}
      {stopped && (
        <p className="hint">
          配信は停止中です。再開するには配信設定で時刻と曜日を指定してください。
        </p>
      )}
    </header>
  );
}

function SourceOpen({
  issue,
  article,
  heading,
  onOpen,
}: {
  issue: Issue;
  article: Article;
  heading: string;
  onOpen: OpenSource;
}) {
  return (
    <button
      type="button"
      className="briefing-source-open"
      onClick={() => onOpen(issue, article)}
    >
      <span className="briefing-source-title">{heading}</span>
      <span className="briefing-source-meta">
        <Stamp id={article.sourceId} />
        <span>{title(article.source)}</span>
        <time>{dateLabel(article.published, true)}</time>
      </span>
    </button>
  );
}

function SourceUnavailable({ heading }: { heading: string }) {
  return (
    <div className="briefing-source-open">
      <span className="briefing-source-title">{heading}</span>
      <span className="briefing-source-meta">
        配信元の記事は現在利用できません
      </span>
    </div>
  );
}

function SourceSave({
  article,
  heading,
  busy,
  onSave,
}: {
  article: Article;
  heading: string;
  busy: boolean;
  onSave: SaveArticle;
}) {
  const label = article.saved ? "保存を解除" : "あとで読む";
  return (
    <button
      type="button"
      className="result-save"
      aria-label={`${heading}を${label}`}
      title={label}
      aria-pressed={article.saved}
      disabled={busy}
      onClick={() => onSave(article)}
    >
      <Bookmark fill={article.saved ? "currentColor" : "none"} />
    </button>
  );
}

function SourceRow({
  issue,
  article,
  pinnedTitle,
  representative,
  busy,
  onOpen,
  onSave,
}: {
  issue: Issue;
  article?: Article;
  pinnedTitle?: string;
  representative: boolean;
  busy: boolean;
  onOpen: OpenSource;
  onSave: SaveArticle;
}) {
  const heading = title(pinnedTitle ?? article?.title ?? "");
  return (
    <div
      className="briefing-source"
      data-unavailable={article ? undefined : "true"}
    >
      {article ? (
        <SourceOpen
          issue={issue}
          article={article}
          heading={heading}
          onOpen={onOpen}
        />
      ) : (
        <SourceUnavailable heading={heading} />
      )}
      {representative && article && (
        <SourceSave
          article={article}
          heading={heading}
          busy={busy}
          onSave={onSave}
        />
      )}
    </div>
  );
}

function TopicCard({
  issue,
  topic,
  articlesById,
  busy,
  onOpen,
  onSave,
}: {
  issue: Issue;
  topic: IssueTopic;
  articlesById: Map<string, Article>;
  busy: boolean;
  onOpen: OpenSource;
  onSave: SaveArticle;
}) {
  const sources = topic.articleIds.flatMap((articleId, order) => {
    const item = issue.items.find((row) => row.articleId === articleId);
    const article = articlesById.get(articleId);
    if (!item && !article) {
      return [];
    }
    return [{ articleId, item, article, order }];
  });
  return (
    <section className="briefing-topic" data-kind={topic.kind}>
      <h3 className="briefing-topic-kind">
        {topicLabels[topic.kind] ?? topicLabels.interest}
      </h3>
      <h4 className="briefing-topic-title">{topic.title}</h4>
      <p className="briefing-topic-summary">{topic.summary}</p>
      <div className="briefing-sources">
        {sources.map(({ articleId, item, article, order }) => (
          <SourceRow
            key={articleId}
            issue={issue}
            article={article}
            pinnedTitle={item?.title}
            representative={order === 0}
            busy={busy}
            onOpen={onOpen}
            onSave={onSave}
          />
        ))}
      </div>
    </section>
  );
}

export function Issues() {
  const { library, open, navigate, articlesById } = useReader();
  const { busy, run, notice } = useAction();
  const [picked, setPicked] = useState<string>();
  const issues = library.issues.toSorted((a, b) => b.at - a.at);
  const issue = issues.find((row) => row.id === picked) ?? issues[0];
  const { settings } = library;
  const stopped = settings.times.length === 0 || settings.weekdays.length === 0;
  const unassigned = !settings.ai?.assignments.edition;
  const openSource: OpenSource = (target, article) => {
    const pinned =
      target.items.find((item) => item.articleId === article.id)?.revision ??
      article.revision;
    navigate({
      view: "issue",
      filter: target.id,
      item: article.id,
      revision: String(pinned),
    });
  };
  const save: SaveArticle = (article) =>
    run(() => enqueue(op(article, { field: "saved", value: !article.saved })));
  if (!issue) {
    return (
      <Sheet title={briefingTitle}>
        <BriefingEmpty
          stopped={stopped}
          unassigned={unassigned}
          onAiSettings={() => open({ kind: "aiSettings" })}
          onDelivery={() => open({ kind: "delivery" })}
        />
      </Sheet>
    );
  }
  return (
    <Sheet title={briefingTitle}>
      <article className="briefing">
        <BriefingHeader
          issue={issue}
          issues={issues}
          stopped={stopped}
          unassigned={unassigned}
          onPick={setPicked}
          onAiSettings={() => open({ kind: "aiSettings" })}
        />
        <div className="briefing-topics">
          {issue.topics.map((topic, index) => (
            <TopicCard
              key={`${issue.id}-${index}`}
              issue={issue}
              topic={topic}
              articlesById={articlesById}
              busy={busy}
              onOpen={openSource}
              onSave={save}
            />
          ))}
        </div>
        {notice}
        <div className="actions">
          <Action onClick={() => open({ kind: "delivery" })}>配信設定</Action>
        </div>
      </article>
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
          {issues ? "朝のブリーフィング" : "この検索"}の URL を発行
        </Action>
      )}
      {notice}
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
