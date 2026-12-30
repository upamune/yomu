import {
  Archive,
  Copy,
  Headphones,
  Highlighter,
  Sparkles,
  BookOpen,
  Bookmark,
  CheckCheck,
  Clock3,
  Command,
  Folder,
  History,
  Inbox,
  Keyboard,
  Link2,
  Mail,
  Send,
  RotateCcwClock,
  Moon,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Sun,
  Tag,
  VolumeX,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { dateLabel, folderNames, title } from "../lib/library";
import type { Shortcut } from "../lib/shortcuts";
import { labels, useReader } from "../lib/view";
import type { Place } from "../lib/view";
import { Stamp } from "./common";
import { Brand } from "./ui/brand";
import { IconButton } from "./ui/controls";
import { KeyHint } from "./ui/shortcut";

function Row({
  shortcut,
  search = false,
  to,
  icon,
  label,
  count,
  children,
  onClick,
}: {
  shortcut?: Shortcut;
  search?: boolean;
  to?: Place;
  icon?: LucideIcon;
  label: string;
  count?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
}) {
  const { navigate, place } = useReader();
  const selected =
    to &&
    (place.view ?? "all") === to.view &&
    to.filter === place.filter &&
    to.q === place.q;
  const Icon = icon;
  return (
    <button
      type="button"
      className="shelf-row"
      data-search={search}
      title={label}
      aria-current={selected ? "page" : undefined}
      onClick={() => (to ? navigate(to) : onClick?.())}
    >
      {Icon ? <Icon /> : children}
      <span className="one-line">{label}</span>
      {shortcut && <KeyHint name={shortcut} />}
      {Boolean(count) && (
        <small>
          {typeof count === "number" ? count.toLocaleString("ja-JP") : count}
        </small>
      )}
    </button>
  );
}
function totals({
  articles,
  sources,
}: ReturnType<typeof useReader>["library"]) {
  const unread = new Map<string, number>();
  for (const row of articles) {
    if (!row.read) {
      unread.set(row.sourceId, (unread.get(row.sourceId) ?? 0) + 1);
    }
  }
  const muted = new Set(
    sources.filter((source) => source.muted).map((source) => source.id)
  );
  const visible = articles.filter(
    (row) => !row.duplicateOf && !row.muted && !muted.has(row.sourceId)
  );
  return {
    unread,
    unreadCount: visible.filter((row) => !row.read).length,
    picks: visible.filter((row) => row.level !== "off").length,
    saved: articles.filter((row) => row.saved).length,
  };
}
export function Shelf({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const { open, library } = useReader();
  const { articles, pages, issues, proposals, settings } = library;
  const sources = library.sources.filter((s) => !s.single);
  const { unread, unreadCount, picks, saved } = totals(library);
  const tags = new Set(articles.flatMap((article) => article.tags));
  const folders = new Set(sources.flatMap(folderNames));
  return (
    <nav className="shelf" aria-label="ライブラリ">
      <div className="brand-row">
        <Brand />
        <IconButton
          label={dark ? "ライトモード" : "ダークモード"}
          onClick={toggle}
        >
          {dark ? <Sun /> : <Moon />}
        </IconButton>
      </div>
      <div className="scroll">
        <Row
          search
          icon={Search}
          label="検索"
          shortcut="search"
          onClick={() => open({ kind: "search" })}
        />
        <Row
          icon={Command}
          label="コマンド"
          shortcut="palette"
          onClick={() => open({ kind: "palette" })}
        />
        <Row
          shortcut="all"
          to={{ view: "all" }}
          icon={Inbox}
          label={labels.all}
          count={articles.filter((a) => !a.duplicateOf).length}
        />
        <Row
          shortcut="unread"
          to={{ view: "unread" }}
          icon={Mail}
          label={labels.unread}
          count={unreadCount}
        />
        <Row
          shortcut="picks"
          to={{ view: "picks" }}
          icon={Star}
          label={labels.picks}
          count={picks}
        />
        <Row
          shortcut="saved"
          to={{ view: "saved" }}
          icon={Bookmark}
          label={labels.saved}
          count={saved}
        />
        <Row
          icon={Headphones}
          to={{ view: "podcasts" }}
          label={labels.podcasts}
        />
        <Row
          icon={Link2}
          shortcut="link"
          label="URL を追加"
          onClick={() => open({ kind: "add", later: true })}
        />
        <Row
          icon={Archive}
          shortcut="archive"
          label={labels.archive}
          to={{ view: "archive" }}
          count={
            articles.filter((a) => a.reading?.archivedAt !== undefined).length
          }
        />
        <Row
          icon={Highlighter}
          shortcut="notes"
          label="ハイライト"
          onClick={() => open({ kind: "notes" })}
        />
        <Row
          icon={Sparkles}
          label="AI アシスタント"
          onClick={() => open({ kind: "chat", agent: true })}
        />
        <Row
          icon={Search}
          shortcut="research"
          label="ライブラリに質問"
          onClick={() => open({ kind: "research" })}
        />
        {articles.some((a) => a.duplicateOf) && (
          <Row
            icon={Copy}
            shortcut="duplicates"
            label={labels.duplicates}
            to={{ view: "duplicates" }}
          />
        )}
        <Row
          shortcut="wiki"
          to={{ view: "wiki" }}
          icon={BookOpen}
          label="Wiki"
          count={pages.length}
        />
        {proposals.length > 0 && (
          <Row
            icon={CheckCheck}
            label="承認待ち"
            count={proposals.length}
            onClick={() => open({ kind: "review" })}
          />
        )}
        <Row
          icon={RotateCcwClock}
          label="会話履歴"
          onClick={() => open({ kind: "threads" })}
        />
        <h3>
          定時便
          <IconButton
            label="すべての号"
            onClick={() => open({ kind: "issues" })}
          >
            <History />
          </IconButton>
        </h3>
        {issues
          .toSorted((a, b) => b.at - a.at)
          .slice(0, 3)
          .map((issue) => (
            <Row
              key={issue.id}
              to={{ view: "issue", filter: issue.id }}
              icon={Clock3}
              label={title(issue.title)}
              count={dateLabel(issue.at, true)}
            />
          ))}
        <Row
          icon={Send}
          label="メール・Webhook"
          onClick={() => open({ kind: "delivery" })}
        />
        <h3>
          購読
          <IconButton label="購読を追加" onClick={() => open({ kind: "add" })}>
            <Plus />
          </IconButton>
        </h3>
        {sources.length === 0 && (
          <button
            type="button"
            className="link-action"
            onClick={() => open({ kind: "add" })}
          >
            サイトを追加
          </button>
        )}
        {sources.map((source) => (
          <Row
            key={source.id}
            to={{ view: "source", filter: source.id }}
            label={title(source.title)}
            count={source.muted ? <VolumeX /> : unread.get(source.id)}
          >
            <Stamp id={source.id} />
          </Row>
        ))}
        {folders.size > 0 && <h3>フォルダ</h3>}
        {Array.from(folders, (folder) => (
          <Row
            key={folder}
            to={{ view: "folder", filter: folder }}
            icon={Folder}
            label={folder}
          />
        ))}
        {tags.size > 0 && <h3>タグ</h3>}
        {Array.from(tags, (tag) => (
          <Row
            key={tag}
            to={{ view: "tag", filter: tag }}
            icon={Tag}
            label={tag}
          />
        ))}
        {settings.searches.length > 0 && <h3>保存した検索</h3>}
        {settings.searches.map((q) => (
          <Row key={q} to={{ view: "search", q }} icon={Search} label={q} />
        ))}
      </div>
      <footer>
        <IconButton label="設定" onClick={() => open({ kind: "settings" })}>
          <Settings2 />
        </IconButton>
        <IconButton label="登録端末" onClick={() => open({ kind: "devices" })}>
          <ShieldCheck />
        </IconButton>
        <IconButton
          shortcut="keys"
          label="キーボード操作"
          onClick={() => open({ kind: "keys" })}
        >
          <Keyboard />
        </IconButton>
      </footer>
    </nav>
  );
}
