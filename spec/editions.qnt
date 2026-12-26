// One series. A slot is the ordinal of a scheduled_at_utc, in increasing order.
// Each slot covers two immutable ingestion sequence numbers and one destination.
module editions {
  pure val workers = Set(1, 2)
  pure val slots = 3

  // Zero denotes no lease or no pending attempt. Each worker has one local task.
  var owner: int
  var pending: int -> int
  // Lists retain duplicates so that the safety check can observe them.
  var db: { issues: List[int], items: List[(int, int)], outbox: List[int], cursor: int }
  var previousCursor: int

  action init = all {
    owner' = 0,
    pending' = Map(1 -> 0, 2 -> 0),
    db' = { issues: [], items: [], outbox: [], cursor: 0 },
    previousCursor' = 0,
  }

  action claim(w) = all {
    owner == 0,
    pending.get(w) == 0,
    db.cursor < 2 * slots,
    owner' = w,
    pending' = pending.set(w, db.cursor / 2 + 1),
    db' = db,
    previousCursor' = db.cursor,
  }

  // The worker can still return after the lease expires.
  action expire = all {
    owner != 0,
    owner' = 0,
    pending' = pending,
    db' = db,
    previousCursor' = db.cursor,
  }

  action finish(w, ack, guarded) = {
    val s = pending.get(w)
    // A single database transaction checks the lease, previous cursor and slot.
    val eligible = and {
      owner == w,
      db.cursor == 2 * (s - 1),
      not(db.issues.indices().exists(i => db.issues.nth(i) == s)),
    }
    all {
      s > 0,
      previousCursor' = db.cursor,
      if (eligible or not(guarded)) all {
        owner' = 0,
        // A lost response leaves the same local attempt ready to retry.
        pending' = if (ack) pending.set(w, 0) else pending,
        db' = {
          issues: db.issues.append(s),
          items: db.items.append((s, 2 * s - 1)).append((s, 2 * s)),
          outbox: db.outbox.append(s),
          cursor: 2 * s,
        },
      } else all {
        owner' = owner,
        pending' = pending.set(w, 0),
        db' = db,
      },
    }
  }

  val done = db.cursor == 2 * slots and workers.forall(w => pending.get(w) == 0)
  action transition(guarded) = any {
    claim(1), claim(2), expire,
    finish(1, true, guarded), finish(2, true, guarded),
    finish(1, false, guarded), finish(2, false, guarded),
    all { done, owner' = owner, pending' = pending, db' = db, previousCursor' = db.cursor },
  }
  action step = transition(true)
  // Negative control. An unchecked append accepts stale workers and retries.
  action uncheckedStep = transition(false)

  val monotone = db.cursor >= previousCursor
  val safe = and {
    monotone,
    db.issues.length() <= slots,
    db.issues.indices().forall(i => db.issues.nth(i) == i + 1),
    db.outbox == db.issues,
    db.cursor == 2 * db.issues.length(),
    db.items.length() == db.cursor,
    db.items.indices().forall(i => db.items.nth(i) == (i / 2 + 1, i + 1)),
  }

  run lostAckTest = init.then(claim(1))
    .then(finish(1, false, true)).then(finish(1, true, true))
    .expect(safe and db.issues == [1])
  run expiredWorkerTest = init.then(claim(1)).then(expire)
    .then(claim(2)).then(finish(2, true, true))
    .then(claim(2)).then(finish(2, true, true))
    .then(finish(1, true, true))
    .expect(safe and db.cursor == 4 and db.issues == [1, 2])
}
