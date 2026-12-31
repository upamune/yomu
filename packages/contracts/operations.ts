import { z } from "zod";

const id = z.string().min(1).max(150);
const article = { id, target: id, base: z.int().nonnegative() };
const source = { id, target: id, base: z.literal(0) };
const strings = (length: number, count: number) =>
  z.array(z.string().trim().min(1).max(length)).max(count);
const location = {
  revision: z.int().positive(),
  paragraph: z.int().nonnegative(),
};
const markId = z.string().min(1).max(100);
const createdAt = z.int().nonnegative().max(8640000000000000);
const memo = z.strictObject({
  id: markId,
  text: z.string().trim().min(1).max(4000),
  kind: z.enum(["note", "saved", "ai"]),
  createdAt,
});
const annotation = z.strictObject({
  createdAt: createdAt.optional(),
  ...location,
  id: markId,
  start: z.int().nonnegative(),
  seconds: z.int().min(0).max(604800).optional(),
  quote: z.string().min(1).max(8000),
  // A user-saved translated paragraph is annotation data, never evidence.
  translation: z.string().min(1).max(65536).optional(),
  note: z.string().max(4000),
  tags: strings(80, 24),
});

export const saveNote = z.string().max(1000).trim();
export const articleOperation = z.discriminatedUnion("field", [
  z.strictObject({
    ...article,
    field: z.enum(["read", "saved", "muted"]),
    value: z.boolean(),
  }),
  z.strictObject({
    ...article,
    field: z.literal("played"),
    value: z.int().min(0).max(604800),
  }),
  z.strictObject({
    ...article,
    field: z.literal("memo"),
    value: z.union([memo, markId]),
  }),
  z.strictObject({
    ...article,
    field: z.literal("archive"),
    value: z.literal(true),
  }),
  z.strictObject({
    ...article,
    field: z.literal("manual"),
    value: z.enum(["inherit", "star", "highlight", "off"]),
  }),
  z.strictObject({
    ...article,
    field: z.literal("feedback"),
    value: z.enum(["more", "less", "clear"]),
  }),
  z.strictObject({
    ...article,
    field: z.literal("tags"),
    value: strings(100, 50),
  }),
  z.strictObject({
    ...article,
    field: z.literal("position"),
    value: z.strictObject({ ...location, offset: z.int().nonnegative() }),
  }),
  // A highlight carries its original location. Deletion carries only its ID.
  z.strictObject({
    ...article,
    field: z.literal("annotation"),
    value: z.union([annotation, markId]),
  }),
]);

export const folderList = strings(300, 50);
export const sourceOperation = z.discriminatedUnion("field", [
  z.strictObject({ ...source, field: z.literal("folder"), value: folderList }),
  z.strictObject({
    ...source,
    field: z.enum(["sourceMuted", "blocked"]),
    value: z.boolean(),
  }),
  z.strictObject({
    ...source,
    field: z.literal("unsubscribe"),
    value: z.literal(true),
  }),
]);

export const operations = z
  .array(z.discriminatedUnion("field", [articleOperation, sourceOperation]))
  .max(500);
export type Op = z.infer<typeof operations>[number];
export type ArticleOp = z.infer<typeof articleOperation>;
export type SourceOp = z.infer<typeof sourceOperation>;
type Edit<T> = T extends Op ? Pick<T, "field" | "value"> : never;
export type ArticleEdit = Edit<ArticleOp>;
export type SourceEdit = Edit<SourceOp>;
