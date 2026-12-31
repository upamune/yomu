import { z } from "zod";
import { request } from "./net.ts";
import { need, Problem } from "./store.ts";
import { articleText } from "./parse.ts";

const stackItem = z.object({
  question_id: z.int().positive(),
  body: z.string().min(1),
  title: z.string().optional(),
  owner: z.object({ display_name: z.string() }).optional(),
  accepted_answer_id: z.int().positive().optional(),
  answer_id: z.int().positive().optional(),
});
const stackWait = new Map<string, number>();
export async function readStackOverflow(
  id: string,
  fetch: typeof request = request,
): Promise<ReturnType<typeof articleText>> {
  need(/^[1-9]\d{0,9}$/.test(id));
  const message = "Stack Overflow の質問を取得できませんでした";
  async function load(method: "questions" | "answers", key: string) {
    need(
      (stackWait.get(method) ?? 0) <= Date.now(),
      "Stack Overflow の利用制限中です",
      429,
    );
    const r = await fetch(
      `https://api.stackexchange.com/2.3/${method}/${key}?site=stackoverflow&filter=withbody`,
      { Accept: "application/json" },
    );
    need(r.status === 200, message, 422);
    try {
      const data = z
        .object({
          items: z.array(stackItem).length(1),
          backoff: z.int().nonnegative().optional(),
        })
        .parse(JSON.parse(r.bytes.toString()));
      if (data.backoff) stackWait.set(method, Date.now() + data.backoff * 1000);
      return data.items[0];
    } catch {
      throw new Problem(message, 422);
    }
  }
  const question = await load("questions", id);
  need(String(question.question_id) === id && question.title, message, 422);
  const answerId = question.accepted_answer_id;
  const answer = answerId ? await load("answers", String(answerId)) : undefined;
  if (answer)
    need(
      answer.answer_id === answerId &&
        answer.question_id === question.question_id,
      message,
      422,
    );
  const html =
    `<title>${question.title}</title><div id="question"><div class="js-post-body">${question.body}</div></div>` +
    (answer
      ? `<div class="accepted-answer"><div class="js-post-body">${answer.body}</div></div>`
      : "");
  const page = articleText(html, "https://stackoverflow.com/questions/" + id);
  need(page.paragraphs.length, message, 422);
  const names = [
    question.owner?.display_name,
    answer?.owner?.display_name,
  ].filter(Boolean);
  return { ...page, author: names.join(" · ").slice(0, 200) || undefined };
}
