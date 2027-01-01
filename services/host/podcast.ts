import { z } from "zod";
import type {
  Article,
  Episode,
  FeedDiscovery,
} from "../../packages/contracts/api.ts";
import { groupCues } from "./social.ts";
import { checkedText, intake } from "./intake.ts";
import { need, Problem } from "./store.ts";
import { request, fetchSite, decode, validateURL } from "./net.ts";
import { parseHTML } from "linkedom";

export function seconds(raw: unknown) {
  if (typeof raw === "number")
    return Number.isFinite(raw) && raw >= 0 && raw <= 604800
      ? Math.floor(raw)
      : undefined;
  if (
    typeof raw !== "string" ||
    !/^(?:\d{1,3}:){0,2}\d{1,6}(?:[.,]\d+)?$/.test(raw.trim())
  )
    return;
  return seconds(
    raw
      .trim()
      .replace(",", ".")
      .split(":")
      .reduce((a, b) => 60 * a + Number(b), 0),
  );
}
function publicMedia(raw: string) {
  try {
    const u = validateURL(raw);
    if (
      u.protocol === "https:" &&
      !/^(?:localhost|.*\.local|.*\.localhost|\[.*\]|[.\d]+)$/i.test(u.hostname)
    )
      return raw;
  } catch {
    /* Ignore unusable alternate media. */
  }
}
type Track = {
  name: string;
  url: string;
  type?: string;
  language?: string;
  title?: string;
  start?: string;
};
function chapterList(tracks: { start: unknown; title: unknown }[]) {
  const entries = tracks
    .slice(0, 300)
    .flatMap((c) => {
      const start = seconds(c.start);
      const title =
        typeof c.title === "string" ? c.title.trim().slice(0, 180) : "";
      return title && start !== undefined ? [{ start, title }] : [];
    })
    .sort((a, b) => a.start - b.start);
  return entries.length ? entries : undefined;
}
export function episodeOf(
  media: { url: string; type?: string; duration?: number | string }[],
  duration?: string,
  tracks: Track[] = [],
): Episode | undefined {
  const a = media.find(
    (x) =>
      publicMedia(x.url) &&
      (/^audio\//i.test(x.type ?? "") ||
        /\.(?:m4a|mp3|opus|ogg|aac|wav|flac)(?:[?#]|$)/i.test(x.url)),
  );
  if (!a) return;
  const rank = (x: Track) =>
    (/^ja\b/i.test(x.language ?? "") ? 4 : 0) +
    (/json|vtt|subrip|srt/i.test(x.type || x.url) ? 2 : 0);
  const t = tracks
    .filter((x) => x.name === "transcript" && publicMedia(x.url))
    .sort((a, b) => rank(b) - rank(a))[0];
  return {
    audio: a.url,
    duration: seconds(duration) || seconds(a.duration),
    transcriptUrl: t?.url,
    language: t?.language?.slice(0, 40),
    chaptersUrl: tracks.find((x) => x.name === "chapters" && publicMedia(x.url))
      ?.url,
    chapters: chapterList(
      tracks
        .filter((x) => x.name === "chapter")
        .map((x) => ({ start: x.start, title: x.title })),
    ),
  };
}
function parseTracks(raw: string) {
  const o: unknown = JSON.parse(raw);
  const rows = Array.isArray(o) ? o : (o as { segments?: unknown })?.segments;
  if (!Array.isArray(rows) || rows.length > 50000)
    throw new Problem("書き起こしの形式に対応していません");
  return rows.flatMap((r): [number, string][] => {
    const ms = Number(r?.startTime ?? r?.start) * 1000;
    if (typeof r?.body !== "string" && typeof r?.text !== "string") return [];
    const speaker =
      typeof r.speaker === "string" ? r.speaker.trim().slice(0, 75) : "";
    return [[ms, (speaker ? speaker + "　" : "") + String(r.body ?? r.text)]];
  });
}
export function timedText(raw: string) {
  const cues: [number, string][] = [];
  const lines = raw
    .trim()
    .replaceAll("\r", "")
    .split(/\n[ \t]*\n/);
  for (const block of lines) {
    const parts = block.split("\n");
    const index = parts.findIndex((s) => s.includes("-->"));
    if (index === -1) continue;
    const time = parts[index].split("-->")[0].trim();
    const ms =
      time
        .replace(",", ".")
        .split(":")
        .reduce((a, b) => a * 60 + Number(b), 0) * 1000;
    const text = parts
      .slice(index + 1)
      .join(" ")
      .replace(/<v\s+([^>]+)>/gi, "$1　")
      .replace(/<[^>]*>/g, "")
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">");
    if (seconds(time) !== undefined) cues.push([ms, text]);
  }
  return cues;
}
// Publisher-supplied transcripts are separate documents, not show notes.
export function transcriptLink(page: string, hrefs: string[]) {
  const base = URL.parse(page);
  if (!base) return;
  const match = hrefs
    .map((href) => URL.parse(href, base))
    .find(
      (u) =>
        u &&
        u.origin === base.origin &&
        !u.search &&
        !u.hash &&
        /(?:[-/]transcript|\.(?:srt|vtt))\/?$/i.test(u.pathname) &&
        u.pathname !== base.pathname,
    );
  if (match) return publicMedia(match.href);
}

export function transcript(raw: string) {
  const trimmed = raw.trim();
  let cues: [number, string][] = [];
  if (/^[{[]/.test(trimmed)) cues = parseTracks(trimmed);
  else if (!trimmed.startsWith("<") && trimmed.includes("-->"))
    cues = timedText(trimmed);
  else {
    let text = raw;
    if (/^</.test(trimmed)) {
      const { document } = parseHTML(raw);
      for (const node of document.querySelectorAll(
        "script,style,nav,aside,button,form,header,footer",
      ))
        node.remove();
      const body = document.querySelector("article,main") ?? document.body;
      const segments = body.querySelectorAll(".ts-segment");
      if (segments.length) {
        for (const segment of segments) {
          const stamp = segment
            .querySelector(".ts-timestamp a, .ts-timestamp")
            ?.textContent?.match(/\d{1,3}:\d{2}(?::\d{2})?/)?.[0];
          const start = seconds(stamp);
          const speaker = segment
            .querySelector(".ts-name")
            ?.textContent?.trim();
          const line = segment.querySelector(".ts-text")?.textContent?.trim();
          if (!line) continue;
          if (start === undefined)
            throw new Problem("書き起こしの時刻を読み取れませんでした");
          cues.push([start * 1000, speaker ? speaker + "　" + line : line]);
        }
        return normalizeCues(cues, true);
      }
      for (const node of body.querySelectorAll("p,li,br,div")) node.after("\n");
      text = body.textContent ?? "";
    }
    const paragraphs = checkedText(
      text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    need(paragraphs.length, "書き起こしが空です");
    return { paragraphs, starts: [] as number[] };
  }
  // Keep the publisher's speaker delimiter and turn boundaries. Subtitle
  // grouping collapses whitespace and would join consecutive speakers.
  return normalizeCues(
    cues,
    cues.some(([, text]) => /^[^　]{1,75}　/u.test(text)),
  );
}
export function normalizeCues(cues: [number, string][], turns = false) {
  need(
    cues.length <= 50000 &&
      cues.every(([ms]) => Number.isFinite(ms) && ms >= 0 && ms <= 604800000),
    "時刻の範囲が不正です",
  );
  cues.sort((a, b) => a[0] - b[0]);
  const { starts, paragraphs } = turns
    ? {
        starts: cues.map(([time]) => Math.floor(time / 1000)),
        paragraphs: cues.map(([, line]) => line),
      }
    : groupCues(cues);
  need(starts.length, "書き起こしが空です");
  if (paragraphs.length > intake.paragraphs) {
    // Frequent pauses and subtitle lines must not exhaust the article row budget.
    const stride = Math.ceil(paragraphs.length / intake.paragraphs);
    const grouped: string[] = [];
    const times: number[] = [];
    for (let i = 0; i < paragraphs.length; i += stride) {
      times.push(starts[i]);
      grouped.push(paragraphs.slice(i, i + stride).join(" "));
    }
    return { starts: times, paragraphs: checkedText(grouped, 1024 * 1024) };
  }
  return { starts, paragraphs: checkedText(paragraphs, 1024 * 1024) };
}
export async function episodePage(
  a: Article,
  fetch: typeof fetchSite,
  recognize?: (audio: string) => Promise<ReturnType<typeof normalizeCues>>,
) {
  const ep = need(a.episode);
  const read = async (url: string) => {
    const res = await fetch(url);
    need(res.status === 200, "字幕を取得できませんでした", 502);
    return decode(res);
  };
  let data;
  let generated = false;
  let transcriptUrl = ep.transcriptUrl;
  // Older saved episodes and feeds may only carry the publisher's page URL.
  if (
    !transcriptUrl &&
    recognize &&
    a.url &&
    a.url !== ep.audio &&
    publicMedia(a.url) &&
    !new URL(a.url).search
  ) {
    try {
      const page = await read(a.url);
      if (page.trimStart().startsWith("<")) {
        const { document } = parseHTML(page);
        transcriptUrl = transcriptLink(
          a.url,
          Array.from(
            document.querySelectorAll("article a[href],main a[href]"),
            (a) => a.getAttribute("href") ?? "",
          ),
        );
      }
    } catch {
      /* The enclosure can still be recognized locally. */
    }
  }
  if (transcriptUrl)
    try {
      data = transcript(await read(transcriptUrl));
    } catch {
      if (!recognize)
        throw new Problem("公開された書き起こしを取得できませんでした", 422);
    }
  if (!data) {
    if (!recognize) throw new Problem("公開された書き起こしがありません", 422);
    data = await recognize(ep.audio);
    generated = true;
  }
  let chapters = ep.chapters;
  if (ep.chaptersUrl)
    try {
      const json = JSON.parse(await read(ep.chaptersUrl));
      if (Array.isArray(json.chapters))
        chapters =
          chapterList(
            json.chapters
              .slice(0, 300)
              .map((x: { startTime: number; title: string }) => ({
                start: x.startTime,
                title: x.title,
              })),
          ) ?? chapters;
    } catch {
      /* The chapter index is optional. */
    }
  return {
    title: a.title,
    author: a.author,
    paragraphs: data.paragraphs,
    episode: {
      ...ep,
      transcriptUrl,
      chapters,
      generated,
      starts: data.starts,
      description: ep.description ?? a.paragraphs.join("\n\n").slice(0, 32000),
    },
  };
}

export const podcastQuery = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\r\n:/?@]+$/, "番組名で検索してください"),
});
export async function searchShows(
  input: unknown,
  get = request,
): Promise<FeedDiscovery> {
  const { query } = podcastQuery.parse(input);
  const params = new URLSearchParams({
    term: query,
    country: "jp",
    lang: "ja_jp",
    media: "podcast",
    entity: "podcast",
    limit: "15",
  });
  const reply = await get("https://itunes.apple.com/search?" + params);
  need(
    reply.status === 200,
    "番組を検索できませんでした。RSS の URL からも購読できます",
    502,
  );
  const data = JSON.parse(decode(reply));
  need(Array.isArray(data.results), "検索結果の形式が不正です");
  const seen = new Set<string>();
  const feeds = data.results
    .slice(0, 15)
    .flatMap((r: Record<string, unknown>) => {
      if (
        typeof r?.feedUrl !== "string" ||
        typeof r.collectionName !== "string" ||
        !publicMedia(r.feedUrl) ||
        seen.has(r.feedUrl)
      )
        return [];
      seen.add(r.feedUrl);
      return [
        {
          title: r.collectionName.slice(0, 200),
          url: r.feedUrl,
          headlines:
            typeof r.artistName === "string"
              ? [r.artistName.slice(0, 100)]
              : [],
        },
      ];
    });
  need(
    feeds.length,
    "番組が見つかりません。名前を変えるか RSS の URL を入力してください",
    404,
  );
  return { feeds, links: [] };
}
