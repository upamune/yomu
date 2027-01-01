import { randomUUID, randomBytes } from "node:crypto";
import { z } from "zod";
import { Store, digest, token, need } from "./store.ts";
export type Identity = {
  id: string;
  name: string;
  kind: string;
  folder: string | null;
  scopes: string[];
};
export function issue(
  db: Store,
  name: string,
  kind: "device" | "web" | "mcp" | "bridge",
  scopes: string[] = [],
  folder?: string,
) {
  const secret = token(),
    deviceId = randomUUID();
  db.run(
    "INSERT INTO devices(id,hash,name,kind,scopes,folder,expires) VALUES(?,?,?,?,?,?,?)",
    deviceId,
    digest(secret),
    name,
    kind,
    JSON.stringify(scopes),
    folder ?? null,
    db.now() + (kind === "web" ? 30 : 365) * 86400000,
  );
  return { token: secret, deviceId };
}
export function authorize(db: Store, secret: string, kind: string) {
  const row = need(
    db.one(
      "SELECT id,name,kind,scopes,folder FROM devices WHERE hash=? AND kind=? AND expires>?",
      digest(secret),
      kind,
      db.now(),
    ),
    "端末を登録してください",
    401,
  );
  return { ...row, scopes: JSON.parse(row.scopes) } as Identity;
}
export function code(db: Store) {
  const code = randomBytes(8).toString("hex").toUpperCase();
  db.run("DELETE FROM pairing");
  db.run("INSERT INTO pairing VALUES(?,?)", digest(code), db.now() + 300000);
  return { code };
}
export function pair(db: Store, body: unknown) {
  const data = z
    .object({
      name: z.string().trim().min(1).max(120),
      code: z.string().max(128),
      web: z.boolean().optional(),
    })
    .parse(body);
  return db.atomic(() => {
    need(
      db.run(
        "DELETE FROM pairing WHERE hash=? AND expires>?",
        digest(data.code.normalize("NFKC").replaceAll(/[\s-]/gu, "").toUpperCase()),
        db.now(),
      ).changes,
      "ワンタイムコードが正しくないか、期限が切れています。",
      401,
    );
    return {
      ...issue(db, data.name, data.web ? "web" : "device"),
      web: data.web,
    };
  });
}
