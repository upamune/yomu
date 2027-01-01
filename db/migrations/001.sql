CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,hash TEXT UNIQUE,name TEXT,kind TEXT,scopes TEXT,folder TEXT,expires INTEGER,cursor INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS pairing(hash TEXT PRIMARY KEY,expires INTEGER);
CREATE TABLE IF NOT EXISTS feeds(hash TEXT PRIMARY KEY,device TEXT REFERENCES devices(id) ON DELETE CASCADE,query TEXT,issues INTEGER);
-- Replicated entities retain only their latest change, including tombstones.
CREATE TABLE IF NOT EXISTS library(seq INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,id TEXT,body TEXT,UNIQUE(kind,id));
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED,body,tokenize="trigram");
CREATE TABLE IF NOT EXISTS polls(id TEXT PRIMARY KEY,url TEXT,rule TEXT,etag TEXT,modified TEXT,due INTEGER,failures INTEGER DEFAULT 0,generation INTEGER DEFAULT 0,lease INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS revisions(id TEXT,version INTEGER,digest TEXT,body TEXT,at INTEGER,PRIMARY KEY(id,version));
CREATE TABLE IF NOT EXISTS clocks(id TEXT,field TEXT,version INTEGER,writer TEXT,PRIMARY KEY(id,field));
CREATE TABLE IF NOT EXISTS operations(device TEXT,id TEXT,conflict INTEGER,PRIMARY KEY(device,id));
CREATE TABLE IF NOT EXISTS conflicts(device TEXT,op TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS signals(id TEXT,action TEXT,kind TEXT,source TEXT,topics TEXT,at INTEGER,PRIMARY KEY(id,action));
CREATE TABLE IF NOT EXISTS evaluations(id TEXT PRIMARY KEY,at INTEGER,published INTEGER,score INTEGER,level TEXT,wanted INTEGER);
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT,kind TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS series(id TEXT PRIMARY KEY,cursor INTEGER,last INTEGER,config TEXT);
CREATE TABLE IF NOT EXISTS slots(series TEXT,slot INTEGER,lo INTEGER,hi INTEGER,generation INTEGER,lease INTEGER,batch TEXT,state TEXT,PRIMARY KEY(series,slot));
CREATE TABLE IF NOT EXISTS issue_items(issue TEXT,article TEXT,revision INTEGER,PRIMARY KEY(issue,article));
CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,channel TEXT,destination TEXT,event TEXT,status TEXT,payload TEXT,attempts INTEGER DEFAULT 0,due INTEGER,UNIQUE(event,channel,destination));
CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY,action TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS usage(month TEXT PRIMARY KEY,reserved INTEGER);
CREATE TABLE IF NOT EXISTS ai_jobs(id TEXT PRIMARY KEY,provider TEXT,request TEXT,expires INTEGER,response TEXT);
PRAGMA user_version=1;
CREATE TABLE IF NOT EXISTS headlines(id TEXT PRIMARY KEY,source TEXT,published INTEGER,title TEXT,url TEXT,story TEXT);
CREATE INDEX IF NOT EXISTS by_date ON headlines(published DESC,id);
CREATE INDEX IF NOT EXISTS headlines_url ON headlines(url);
CREATE TABLE IF NOT EXISTS speech_parts(
  article TEXT NOT NULL,revision INTEGER NOT NULL,start INTEGER NOT NULL,
  signature TEXT NOT NULL,cues TEXT NOT NULL,PRIMARY KEY(article,start)
);
CREATE INDEX IF NOT EXISTS queued_speech ON library(seq) WHERE kind='articles' AND json_extract(body,'$.speech')='queued';
CREATE INDEX IF NOT EXISTS queued_fulltext ON library(seq) WHERE kind='articles' AND json_extract(body,'$.content')='queued';
CREATE INDEX IF NOT EXISTS queued_briefs ON library(seq) WHERE kind='articles' AND json_extract(body,'$.reading.brief.status')='queued';
CREATE INDEX IF NOT EXISTS due_outbox ON outbox(due) WHERE status='queued';
CREATE INDEX IF NOT EXISTS library_by_kind ON library(kind,seq DESC) WHERE body IS NOT NULL;
CREATE INDEX IF NOT EXISTS polls_due ON polls(due);
CREATE INDEX IF NOT EXISTS pending_slot ON slots(series) WHERE state='pending';
CREATE INDEX IF NOT EXISTS by_thread ON library(json_extract(body,'$.thread'),seq DESC) WHERE kind='messages' AND body IS NOT NULL;
CREATE INDEX IF NOT EXISTS headlines_source ON headlines(source);
CREATE INDEX IF NOT EXISTS revision_size ON revisions(length(CAST(body AS BLOB)));
CREATE INDEX IF NOT EXISTS queued_rss ON library(json_extract(body,'$.rss.status'),seq)
  WHERE kind='articles' AND json_extract(body,'$.rss.status') IS NOT NULL;
CREATE TABLE IF NOT EXISTS article_selections(seq INTEGER PRIMARY KEY,source TEXT NOT NULL,candidates TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS headlines_story ON headlines(story);

-- One outstanding run per automatic AI queue. Only random IDs leave this database.
CREATE TABLE IF NOT EXISTS ai_runs (
  id TEXT PRIMARY KEY, lane TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_steps (
  run TEXT NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE, step TEXT NOT NULL,
  response TEXT, PRIMARY KEY(run, step)
) WITHOUT ROWID;

-- A saved article may still be fetching its full text or awaiting an RSS translation.
-- The job link is removed when a reader takes over the request.
CREATE TABLE IF NOT EXISTS saved_translations (
  article TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL,
  reasoning TEXT NOT NULL, job TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS saved_waiting ON saved_translations(job) WHERE job IS NULL;

-- Translation requests survive the reader disconnecting. A job owns a contiguous
-- prefix of encrypted batches. The single running claim is fenced by ai_runs.
CREATE TABLE IF NOT EXISTS translation_jobs (
  id TEXT PRIMARY KEY, article TEXT NOT NULL, revision INTEGER NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, target INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','paused','failed','ready')),
  done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, bytes INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL, run TEXT UNIQUE,
  reasoning TEXT NOT NULL DEFAULT '',
  UNIQUE(article,revision,provider,model,target,reasoning)
);
CREATE INDEX IF NOT EXISTS translation_pending ON translation_jobs(state,updated);
CREATE TABLE IF NOT EXISTS translation_parts (
  job TEXT NOT NULL REFERENCES translation_jobs(id) ON DELETE CASCADE,
  first INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(job,first)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS feed_bindings(item TEXT PRIMARY KEY,article TEXT NOT NULL UNIQUE,permalink TEXT NOT NULL);

-- A compact cursor per article/annotation. No copy of the text, notes or translations.
CREATE TABLE IF NOT EXISTS reading_index(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, article TEXT NOT NULL, mark TEXT NOT NULL,
  source TEXT NOT NULL, fingerprint TEXT NOT NULL, flags INTEGER NOT NULL,
  changed INTEGER NOT NULL, UNIQUE(article,mark)
);
