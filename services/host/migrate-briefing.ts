import type { Store } from "./store.ts";

// One-time retirement of 定時便 and custom series. Keeps articles, marks,
// positions, queued work, devices and keys intact.
export function migrateBriefing(db: Store) {
  if (db.one("SELECT 1 FROM config WHERE key='briefing'")) return;
  db.atomic(() => {
    db.run("DELETE FROM slots");
    db.run("DELETE FROM series WHERE id!='main'");
    db.run(
      "REPLACE INTO library(kind,id,body) SELECT 'issues',id,NULL FROM library WHERE kind='issues' AND body IS NOT NULL",
    );
    db.run(
      `DELETE FROM issue_items WHERE NOT EXISTS (
        SELECT 1 FROM library WHERE kind='issues' AND id=issue_items.issue AND body IS NOT NULL
      )`,
    );
    db.run("DELETE FROM feeds WHERE issues=1");
    db.run(
      "UPDATE outbox SET status='held' WHERE event LIKE 'edition.%' AND status IN ('queued','sending')",
    );
    for (const row of db.rows(
      `SELECT d.body FROM library d JOIN outbox o ON o.id=d.id
       WHERE d.kind='deliveries' AND d.body IS NOT NULL
       AND o.event LIKE 'edition.%' AND o.status='held'`,
    )) {
      const delivery = JSON.parse(row.body);
      if (delivery.status === "queued" || delivery.status === "sending")
        db.put("deliveries", { ...delivery, status: "held" });
    }
    const settings = db.settings;
    const first = settings.times[0];
    const times =
      typeof first === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(first)
        ? [first]
        : [];
    let email = settings.email;
    let webhook = settings.webhook;
    if (email.mode === "edition" && email.enabled)
      email = { ...email, enabled: false };
    if (webhook.mode === "edition" && webhook.enabled)
      webhook = { ...webhook, enabled: false };
    if (
      email !== settings.email ||
      webhook !== settings.webhook ||
      times.length !== settings.times.length ||
      times[0] !== settings.times[0]
    )
      db.settings = { ...settings, email, webhook, times };
    const cutoff = db.now() - 86400000;
    const cursor = db.one(
      "SELECT coalesce(max(seq),0) n FROM events WHERE at<=?",
      cutoff,
    ).n;
    db.run("UPDATE series SET cursor=max(cursor,?) WHERE id='main'", cursor);
    db.run("INSERT INTO config VALUES('briefing','1')");
  });
}
