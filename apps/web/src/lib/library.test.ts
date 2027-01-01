import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { Article, Snapshot } from "./library";
import {
  commitPage,
  dateLabel,
  articleMatcher,
  suggestions,
  unchanged,
  merge,
  folderNames,
  op,
  sourceOp,
  optimistic,
  safeUrl,
  title,
  unresolved,
} from "./library";
import { articlesIn, citationFor } from "./view";

const article: Article = {
  id: "a",
  sourceId: "s",
  source: "旅の日記",
  title: "ＡＢＣの旅",
  url: "https://example.org/1",
  published: 1,
  paragraphs: ["乗り場まで徒歩で 2 分", "出航時刻を確認する"],
  revision: 2,
  tags: ["航路"],
  read: false,
  saved: false,
  muted: false,
  level: "off",
  manual: "inherit",
  score: 30,
  reason: "",
  version: 4,
};
const route = { enabled: false, mode: "edition", filter: "picks" } as const;
const snapshot: Snapshot = {
  cursor: 4,
  reset: false,
  deleted: [],
  settings: {
    days: 21,
    enabled: true,
    searches: [],
    times: [],
    weekdays: [],
    zone: "Asia/Tokyo",
    email: route,
    webhook: route,
    providers: [],
  },
  proposals: [],
  messages: [],
  issues: [],
  deliveries: [],
  sources: [],
  articles: [article],
};

describe("差分同期", () => {
  it("新しい再生位置が確定した回だけ古い競合を解消する", () => {
    const previous = op(article, { field: "played", value: 0 });
    const other = { ...previous, id: "another", target: "b" };
    const tags = op(article, { field: "tags", value: ["港"] });
    const resume = op(article, { field: "played", value: 245 });
    const copy = {
      deviceId: "web",
      snapshot,
      pending: [resume],
      conflicts: [previous, other, tags],
    };
    const sent = new Set([resume.id]);

    expect(commitPage(copy, snapshot, new Set(), []).conflicts).toStrictEqual(
      copy.conflicts
    );
    expect(commitPage(copy, snapshot, sent, [resume]).conflicts).toContain(
      previous
    );

    const next = { ...snapshot, articles: [{ ...article, played: 245 }] };

    expect(commitPage(copy, next, sent, []).conflicts).toStrictEqual([
      other,
      tags,
    ]);
  });

  it("未送信のフォルダ変更は順序を保ち、空の配列で全解除する", () => {
    const source = {
      id: "s",
      title: "旅",
      url: "",
      folder: "前",
      muted: false,
      blocked: false,
      status: "正常",
      render: false,
    };
    const library = { ...snapshot, sources: [source] };
    const move = sourceOp(source, { field: "folder", value: ["船旅", "海"] });
    const clear = sourceOp(source, { field: "folder", value: [] });

    expect(move.base).toBe(0);
    expect(folderNames(optimistic(library, [move]).sources[0])).toStrictEqual([
      "船旅",
      "海",
    ]);
    expect(
      folderNames(optimistic(library, [move, clear]).sources[0])
    ).toStrictEqual([]);
    expect(folderNames(source)).toStrictEqual(["前"]);
  });

  it("競合の再送では変更内容だけ引き継ぎ、操作 ID と基底版を更新する", () => {
    const prior = op(article, { field: "manual", value: "star" });
    const retry = op({ ...article, version: 7 }, prior);

    expect(retry.id).not.toBe(prior.id);
    expect(retry).toStrictEqual({ ...prior, base: 7, id: retry.id });
  });

  it("最後のページまで操作を残し、同期中に追加された操作は送信済みにしない", () => {
    const saved = op(article, { field: "saved", value: true });
    const next = op(article, { field: "read", value: true });
    const sent = new Set([saved.id]);
    const copy = {
      deviceId: "a",
      snapshot,
      pending: [saved, next],
      conflicts: [],
    };
    const first = commitPage(
      copy,
      { ...snapshot, cursor: 5, more: true, articles: [] },
      sent,
      []
    );

    expect(first.pending).toStrictEqual([saved, next]);

    const last = commitPage(
      first,
      { ...snapshot, cursor: 6, articles: [{ ...article, saved: true }] },
      sent,
      []
    );

    expect(last.pending).toStrictEqual([next]);
    expect(last.snapshot?.articles[0]?.saved).toBeTruthy();
  });

  it("差分なしの同期と、同じカーソルの設定更新・リセットを区別する", () => {
    const empty = { ...snapshot, articles: [] };

    expect(unchanged(snapshot, empty)).toBeTruthy();
    expect(unchanged(undefined, empty)).toBeFalsy();
    expect(unchanged(snapshot, { ...empty, reset: true })).toBeFalsy();
    expect(unchanged(snapshot, { ...empty, cursor: 5 })).toBeFalsy();
  });

  it("設定だけの差分では記事一覧を作り直さない", () => {
    const empty = { ...snapshot, articles: [] };
    const settings = { ...empty.settings, enabled: false };

    expect(unchanged(snapshot, { ...empty, settings })).toBeFalsy();
    expect(merge(snapshot, { ...empty, settings }).articles).toBe(
      snapshot.articles
    );
  });

  it("削除は同じ種類と ID にだけ効く", () => {
    const source = {
      id: "a",
      title: "旅",
      folder: "",
      url: "",
      muted: false,
      blocked: false,
      status: "正常",
      render: false,
    };
    const result = merge(
      { ...snapshot, sources: [source] },
      { ...snapshot, articles: [], deleted: [{ kind: "articles", id: "a" }] }
    );

    expect(result.sources).toStrictEqual([source]);
    expect(result.articles).toStrictEqual([]);
  });

  it("リセット後も未送信の手動スターと未読を重ねる", () => {
    const pending = [
      op(article, { field: "read", value: false }),
      op(article, { field: "manual", value: "star" }),
    ];
    const latest = merge(snapshot, {
      ...snapshot,
      reset: true,
      articles: [{ ...article, read: true }],
    });

    expect(optimistic(latest, pending).articles[0]).toMatchObject({
      read: false,
      level: "star",
      manual: "star",
    });
    expect(latest.articles[0]).toMatchObject({ read: true, level: "off" });
  });

  it("再起動時に最後の未送信の段落と文字位置を復元する", () => {
    const position = { revision: article.revision, paragraph: 1, offset: 4 };
    const pending = [
      op(article, { field: "position", value: { ...position, paragraph: 0 } }),
      op(article, { field: "saved", value: true }),
      op(article, { field: "position", value: position }),
    ];

    expect(optimistic(snapshot, pending).articles[0]).toMatchObject({
      saved: true,
      position,
    });
    expect(snapshot.articles[0].position).toBeUndefined();
  });

  it("同じ値の再送を競合と誤認しない。明示的な未読との競合は残す", () => {
    const same = op(article, { field: "read", value: false });
    const conflict = op(article, { field: "read", value: true });

    expect(unresolved(snapshot, [same, conflict])).toStrictEqual([conflict]);
  });

  it("圏外での評価と取り消しを再現し、反映済みの評価だけ競合から外す", () => {
    const more = op(article, { field: "feedback", value: "more" });
    const less = op(article, { field: "feedback", value: "less" });
    const clear = op(article, { field: "feedback", value: "clear" });
    const rated = optimistic(snapshot, [more, less]);

    expect(rated.articles[0].feedback).toBe("less");
    expect(unresolved(rated, [more, less])).toStrictEqual([more]);

    const cleared = optimistic(rated, [clear]);

    expect(cleared.articles[0].feedback).toBeUndefined();
    expect(unresolved(cleared, [clear])).toStrictEqual([]);
  });

  it("重複した差分と再送は結果を変えない", () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 1, maxLength: 32 }),
        (values) => {
          const pending = values.map((value) =>
            op(article, { field: "saved", value })
          );
          const delta = {
            ...snapshot,
            articles: values.map((read, index) => ({
              ...article,
              id: String(index),
              read,
            })),
          };
          const applied = merge(snapshot, delta);

          expect(merge(applied, delta)).toStrictEqual(applied);

          const overlay = optimistic(applied, pending);

          expect(overlay.articles[0].saved).toBe(values.at(-1));
          expect(optimistic(overlay, pending)).toStrictEqual(overlay);
        }
      ),
      { seed: 20_261_227, numRuns: 300 }
    );
  });
});

describe("記事の読み方", () => {
  it("検索候補は先頭の 8 件で本文の走査を終える", () => {
    const first = Array.from({ length: 8 }, (_, index) => ({
      ...article,
      id: String(index),
    }));
    const last = {
      ...article,
      get paragraphs(): string[] {
        throw new Error("unexpected scan");
      },
    };

    expect(suggestions([...first, last], "出航")).toStrictEqual(first);
  });

  it("ミュートしてもすべての記事には残す", () => {
    const state = { ...snapshot, articles: [{ ...article, muted: true }] };

    expect(articlesIn(state, { view: "unread" })).toHaveLength(0);
    expect(articlesIn(state, { view: "all" })).toHaveLength(1);
  });

  it("全角英数を正規化し、配信元・タグ・本文も検索する", () => {
    expect(articleMatcher("aBc 航路 出航 日記")(article)).toBeTruthy();
    expect(articleMatcher("ＡＢＣ 雨")(article)).toBeFalsy();
  });

  it("引用は段落と版を固定する", () => {
    expect(citationFor(article, 1)).toStrictEqual({
      articleId: "a",
      revision: 2,
      paragraph: 1,
      quote: "出航時刻を確認する",
    });
  });

  it("欠損値に表示名を付け、実行可能な URL を表示しない", () => {
    expect(title("  ")).toBe("無題");
    expect(dateLabel(0)).toBe("日時不明");
    expect(safeUrl(["javascript", "alert(1)"].join(":"))).toBeUndefined();
    expect(safeUrl("https://name@example.org/")).toBeUndefined();
    expect(safeUrl(article.url)).toBe(article.url);
  });
});
