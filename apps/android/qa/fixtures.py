"""Local Android UI fixtures. Only binds loopback. Use an isolated emulator and adb reverse."""
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from uuid import NAMESPACE_URL, uuid4, uuid5

NOW = int(time.time() * 1000)
DELAY = float(os.environ.get("YOMU_QA_DELAY", 0))
ART = Path(__file__).resolve().parents[3] / "prototype" / "images"
SETS = {"demo": 9, "worst": 9, "one": 1, "empty": 0, "huge": 1000}
TITLES = [
    ("瀬戸内航路", "フェリーの冬ダイヤ、朝の便は 15 分早く", "最初の便の出発時刻が、午前 7 時半から 7 時 15 分に変わります。", "ferry"),
    ("まちの余白", "路地裏の喫茶店で、豆の声を聞く", "街が起き出す少し前。カウンターの隅から、いつもの朝が始まります。", "cafe"),
    ("音と暮らし", "マイクを一本だけ持って、外へ", "風が止む一瞬と会話の合間。旅先で録音した音を振り返ります。", "microphone"),
    ("建物を歩く", "午後の日差しをやわらげる深い軒", "少しずつ違う窓の形。暮らしにあわせて建物の顔が変わります。", "facade"),
]
PARAGRAPHS = [
    "今週から季節の予定にあわせて、朝と夕方の運行時間を見直します。休日はこれまでと同じ時間の出発です。",
    "乗り場で手続きを済ませたら、改札の前でお待ちください。大きな荷物をお持ちの方は少し早めにお越しください。",
    "港から見える島の景色も、冬にはまた違った輪郭を見せます。次の便が着く頃には山の上に朝日が昇っています。",
    "変更は来月の第一月曜日からです。詳しい時間については運航会社の案内をご覧ください。",
] * 4
SETTINGS = dict(days=21, enabled=True, zone="Asia/Tokyo", times=["07:30"], weekdays=[0,1,2,3,4,5,6],
                email=dict(enabled=False, mode="edition", filter="picks"), webhook=dict(enabled=False, mode="instant", filter="stars"),
                searches=["冬ダイヤ"], providers=["mock"], models={"mock": ["mock-fast", "mock-long"]},
                ai=dict(revision=1, profiles=[dict(id="p", name="精読", provider="mock", model="mock-long")],
                        assignments=dict(default="p")))


def fixture(name):
    articles, sources = [], {}
    for i in range(SETS[name]):
        source, title, lead, image = TITLES[i % 4]
        source_id = str(i % 4)
        if name == "worst":
            if i % 4 == 0:
                source = "👩🏽‍💻 Aleksandra Wiśniewska-Kowalczyk ・ 東アジア海上交通及び国際物流調査研究所"
                title = "https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved"
            if i % 4 == 1:
                source, title = "旅", "冬"
            if i % 4 == 2:
                source, title = "نور الهدى عبد الرحمن", "👩🏽‍💻 Đặng Thị Ngọc Hân のモバイル開発　\n読書のための余白"
            if i % 4 == 3:
                source, title = "A", ""
        sources[source_id] = dict(id=source_id, title=source, url="https://example.test/news", folder="暮らし",
                                  muted=False, blocked=False, status="登録済み", render=False)
        articles.append(dict(id=f"a{i}", sourceId=source_id, source=source, title=title,
                             url="https://example.test/story", image=image if i % 4 != 2 else None,
                             published=0 if name == "worst" and i == 2 else NOW - i * 3600000,
                             paragraphs=[] if name == "worst" and i == 3 else [lead] + PARAGRAPHS,
                             revision=1, tags=["冬", "交通"], read=i > 2, saved=i == 0, muted=False,
                             level=["star", "highlight", "off", "off"][i % 4], manual="inherit", score=86,
                             reason="評価履歴なし", version=1))
    def topic(kind, title, article_ids, summary):
        return dict(kind=kind, title=title, summary=summary, articleIds=article_ids)

    def topics_for(group):
        if not group:
            return []
        ids = [a["id"] for a in group]
        titles = [a["title"] for a in group]
        overview = "朝のうちに知っておきたい話題を、短くまとめました。"
        if len(ids) >= 4:
            return [
                topic("lead", titles[0], [ids[0], ids[1]], overview),
                topic("interest", titles[1], [ids[1]], overview),
                topic("update", titles[2], [ids[2]], overview),
                topic("discover", titles[3], [ids[3]], overview),
            ]
        if len(ids) >= 2:
            return [
                topic("lead", titles[0], [ids[0], ids[1]], overview),
                topic("interest", titles[1], [ids[1]], overview),
            ]
        return [topic("lead", titles[0], ids[:1], overview)]

    issues = [
        dict(id=f"issue{i}", title="朝のブリーフィング", at=NOW - i * 86400000, summary="街と暮らしのニュースです。",
             items=[dict(articleId=a["id"], title=a["title"], revision=a["revision"]) for a in group],
             topics=topics_for(group), generated=i == 0)
        for i, group in enumerate([articles[:4], articles[2:3]]) if group
    ]
    return dict(articles=articles, sources=list(sources.values()), settings=SETTINGS.copy(),
                cursor=1, reset=True, deleted=[], issues=issues, deliveries=[], proposals=[], messages=[])


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def reply(self, body, code=200, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def route(self):
        path = urlsplit(self.path).path
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or "{}")
        if path == "/v1/pair" and data.get("code") in SETS:
            self.server.library = fixture(data["code"])
            self.server.worst = data["code"] == "worst"
            self.server.ops = []
            self.server.jobs = {}
            return self.reply(dict(token="android-fixture", deviceId="test-device"))
        if self.headers.get("Authorization") != "Bearer android-fixture":
            return self.reply({"error": "未登録"}, 401)
        lib = self.server.library
        if path == "/v1/changes":
            return self.reply(lib)
        if path.startswith("/v1/media/article/a"):
            n = int(path.split("/")[-1][1:])
            if not (self.server.worst and n == 0):
                return self.reply((ART / (TITLES[n % 4][3] + ".jpg")).read_bytes(), kind="image/jpeg")
        if path == "/v1/operations":
            time.sleep(DELAY)
            for op in data["operations"]:
                if op["id"] in self.server.ops:
                    continue
                self.server.ops.append(op["id"])
                article = next((a for a in lib["articles"] if a["id"] == op["target"]), None)
                if article:
                    print(op["field"], op["target"], flush=True)
                    article["version"] += 1
                    article[op["field"]] = op["value"]
                    if op["field"] == "manual":
                        article["level"] = op["value"]
            return self.reply({"conflicts": []})
        if path == "/v1/later":
            article = dict(lib["articles"][0], url=data["url"], id="a"+str(len(lib["articles"])), saved=True)
            lib["articles"].append(article)
            return self.reply(article)
        if path in ("/v1/agent", "/v1/chat") and data.get("web", True) and ("Web" in data["question"] or "これ何" in data["question"] or "具体例" in data["question"]):
            thread = data.get("thread") or str(uuid4())
            for role, text in [("user", data["question"]), ("assistant", "冬の始発は午前7時です。")]:
                msg = dict(id=str(uuid4()), thread=thread, role=role, provider="mock",
                           at=int(time.time()*1000), text=text, citations=[])
                if path == "/v1/agent":
                    msg["agent"] = dict(state="request" if role == "user" else "answer", details=[])
                if role == "assistant":
                    msg["web"] = dict(query="冬の航路", sources=[
                        dict(url="https://example.org/guide", title="フェリーの運航案内と冬期の時刻表"),
                        dict(url="https://example.org/news", title="冬のダイヤ改正のお知らせ")])
                lib["messages"].append(msg)
            return self.reply(msg)
        if path == "/v1/agent":
            rows = lib["articles"][:20]
            thread = data.get("thread") or str(uuid4())
            for role, text, agent in [
                ("user", data["question"], dict(state="request", details=[])),
                ("assistant", f"{len(rows)}件見つかりました。", dict(state="answer",
                    items=[a["id"] for a in rows], details=[a["title"] for a in rows]))
            ]:
                msg = dict(id=str(uuid4()), thread=thread, role=role, provider="mock",
                           at=int(time.time()*1000), text=text, citations=[], agent=agent)
                lib["messages"].append(msg)
            return self.reply(msg)
        if path == "/v1/settings":
            lib["settings"].update(data)
            return self.reply(lib["settings"])
        if path == "/v1/translation-jobs":
            action = data["action"]
            if action == "start":
                article = next(a for a in lib["articles"] if a["id"] == data["articleId"])
                start = data.get("paragraph")
                lines = article["paragraphs"]
                if start is not None:
                    lines = lines[start:start+1]
                job_id = str(uuid5(NAMESPACE_URL, json.dumps(data, sort_keys=True)))
                job = self.server.jobs.setdefault(job_id, dict(lines=lines, start=start or 0, at=time.monotonic(),
                                                               done=0, paused=False))
            else:
                job_id = data["id"]
                job = self.server.jobs.get(job_id)
                if not job:
                    return self.reply({"error": "期限切れ"}, 404)
            total = len(job["lines"])
            now = time.monotonic()
            if not job["paused"]:
                batches = int((now - job["at"]) / DELAY) if DELAY else total
                if batches:
                    if not job["done"]:
                        job["done"] = min(3, total)
                        batches -= 1
                        job["at"] += DELAY
                    job["done"] = min(total, job["done"] + 12 * batches)
                    job["at"] += batches * DELAY
            elif action == "resume":
                job["at"] = now
            if action in ("pause", "resume"):
                job["paused"] = action == "pause"
            done, after = job["done"], data.get("after", 0)
            status = "ready" if done == total else "paused" if job["paused"] else "running"
            return self.reply(dict(id=job_id, start=job["start"] + after, status=status,
                                   paragraphs=job["lines"][after:done], done=done, total=total))
        if path == "/v1/chat":
            ids = data.get("articleIds", [])
            article = next((a for a in lib["articles"] if a["id"] in ids), lib["articles"][0])
            quote = data.get("selection", article["paragraphs"][0])
            thread = data.get("thread", str(uuid4()))
            for role in ["user", "assistant"]:
                msg = dict(id=str(uuid4()), thread=thread, role=role, provider="mock",
                           at=int(time.time()*1000), text=quote if role == "assistant" else data["question"],
                           citations=[] if role == "user" else [dict(articleId=article["id"], revision=1, paragraph=0, quote=quote)])
                lib["messages"].append(msg)
            return self.reply(msg)
        if path in ("/v1/discover", "/v1/preview"):
            return self.reply(dict(feeds=[], links=[dict(title=row[1], url=f"https://example.test/{i}") for i, row in enumerate(TITLES)]))
        if path == "/v1/subscribe":
            return self.reply(lib["sources"][0])
        if path == "/v1/logout":
            return self.reply({})
        return self.reply({"error": "この操作はテストサーバーの対象外です"}, 404)

    do_GET = do_POST = do_PUT = route


if __name__ == "__main__":
    http = ThreadingHTTPServer(("127.0.0.1", 4837), Handler)
    http.library, http.worst, http.ops = fixture("demo"), False, []
    http.serve_forever()
