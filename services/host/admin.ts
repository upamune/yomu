import { monitor } from "./retention.ts";
import { openStore, need } from "./store.ts";
import { issue, code } from "./auth.ts";
import { recover } from "../delivery/jobs.ts";
import { backup } from "node:sqlite";
const db = openStore();
const [cmd, name, scopes, folder] = process.argv.slice(2);
switch (cmd) {
  case "monitor":
    console.log(JSON.stringify(monitor(db)));
    break;
  case "pair":
    console.log(code(db).code);
    break;
  case "reset":
    db.atomic(() => {
      db.run("DELETE FROM devices");
      console.log(code(db).code);
    });
    break;
  case "revoke":
    db.run("DELETE FROM devices WHERE id=?", need(name));
    break;
  case "mcp":
  case "bridge": {
    if (cmd === "mcp") {
      const list = need(scopes).split(",");
      need(
        list.every((s) =>
          [
            "articles",
            "write",
            "subscribe",
            "propose",
            "conversations",
          ].includes(s),
        ),
      );
      if (list.includes("conversations"))
        need(
          list.includes("articles") && folder === undefined,
          "会話には全体の記事権限が必要です",
        );
    }
    console.log(
      JSON.stringify(
        issue(db, need(name), cmd, need(scopes).split(","), folder),
      ),
    );
    break;
  }
  case "backup":
    await backup(db.db, need(name));
    break;
  case "restore-check":
    need(db.one("PRAGMA integrity_check")?.integrity_check === "ok");
    need(!db.one("PRAGMA foreign_key_check"));
    recover(db, true);
    console.log("ok");
    break;
  default:
    throw Error(
      "monitor | pair | reset | revoke ID | mcp NAME SCOPES [FOLDER] | bridge NAME PROVIDERS | backup PATH | restore-check",
    );
}
db.db.close();
