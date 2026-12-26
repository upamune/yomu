// One article and one queued event, with one destination per channel.
// Both destinations deliberately have the same channel-local numeric ID.
module delivery {
  pure val channels = Set("email", "webhook")
  pure def key(c) = (1, c, 1) // event_id, channel, destination_id
  pure val initialJob = {
    phase: "queued", attempts: 0, id: (0, "", 0),
    blockedAt: -1, unknownAt: -1,
  }

  var jobs: str -> { phase: str, attempts: int, id: (int, str, int), blockedAt: int, unknownAt: int }
  var manual: str
  var prediction: bool
  var starred: bool

  action init = all {
    jobs' = Map("email" -> initialJob, "webhook" -> initialJob),
    manual' = "auto", prediction' = false, starred' = false,
  }

  action choose(mode) = all {
    manual' = mode, prediction' = prediction, jobs' = jobs,
    starred' = if (mode == "auto") prediction else mode == "on",
  }

  action classify(value, fault) = all {
    manual' = manual, prediction' = value, jobs' = jobs,
    starred' = if (manual == "auto" or fault == "override") value else starred,
  }

  action keepStar = all {
    manual' = manual, prediction' = prediction, starred' = starred,
  }

  // Blocking freezes the count of started requests. An in-flight one may finish.
  action block(c) = {
    val j = jobs.get(c)
    all {
      j.blockedAt < 0,
      jobs' = jobs.set(c, j.with("blockedAt", j.attempts)),
      keepStar,
    }
  }

  action dispatch(c, fault) = {
    val j = jobs.get(c)
    val id = if (fault == "shared") (1, "email", 1) else key(c)
    all {
      j.attempts < 2,
      j.blockedAt < 0 or fault == "ignoreBlock",
      j.phase == "queued" or (fault == "retryUnknown" and j.phase == "unknown"),
      jobs' = jobs.set(c, { ...j, phase: "sending", attempts: j.attempts + 1, id: id }),
      keepStar,
    }
  }

  action finish(c, result) = {
    val j = jobs.get(c)
    val nextPhase = if (result == "rejected" and j.attempts < 2) "queued" else result
    all {
      j.phase == "sending",
      jobs' = jobs.set(c, {
        ...j, phase: nextPhase,
        unknownAt: if (result == "unknown") j.attempts else j.unknownAt,
      }),
      keepStar,
    }
  }

  action sendStep(c, fault) = any {
    block(c), dispatch(c, fault),
    finish(c, "accepted"), finish(c, "rejected"), finish(c, "unknown"),
  }
  action transition(fault) = any {
    choose("on"), choose("off"), choose("auto"),
    classify(true, fault), classify(false, fault),
    sendStep("email", fault), sendStep("webhook", fault),
  }
  action step = transition("none")

  val manualWins = and {
    manual == "on" implies starred,
    manual == "off" implies not(starred),
    manual == "auto" implies starred == prediction,
  }
  val blockRespected = channels.forall(c => {
    val j = jobs.get(c)
    j.blockedAt < 0 or j.attempts == j.blockedAt
  })
  val noBlindRetry = channels.forall(c => {
    val j = jobs.get(c)
    j.unknownAt < 0 or (j.phase == "unknown" and j.attempts == j.unknownAt)
  })
  val distinctKeys = channels.forall(c => {
    val j = jobs.get(c)
    j.attempts == 0 or j.id == (1, c, 1)
  })
  val safe = manualWins and blockRespected and noBlindRetry and distinctKeys

  // Negative controls. Each removes one independent safeguard.
  action autoWins = transition("override")
  action ignoreBlock = transition("ignoreBlock")
  action retryUnknown = transition("retryUnknown")
  action sharedKey = transition("shared")

  run manualTest = init.then(choose("on")).then(classify(false, "none"))
    .expect(starred).then(choose("off")).then(classify(true, "none"))
    .expect(not(starred)).then(choose("auto")).expect(starred)
  run independentTest = init.then(dispatch("email", "none"))
    .then(finish("email", "unknown")).then(dispatch("webhook", "none"))
    .then(finish("webhook", "accepted"))
    .expect(safe and jobs.get("email").phase == "unknown" and jobs.get("webhook").phase == "accepted")
  run inFlightTest = init.then(dispatch("webhook", "none")).then(block("webhook"))
    .then(finish("webhook", "accepted"))
    .expect(safe and jobs.get("webhook").blockedAt == 1)
  run retryTest = init.then(dispatch("email", "none")).then(finish("email", "rejected"))
    .then(dispatch("email", "none")).then(finish("email", "accepted"))
    .expect(safe and jobs.get("email").attempts == 2)
}
