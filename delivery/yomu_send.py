"""One explicit delivery of a yomu event. No network unless called with --send."""

import argparse
import email.utils
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
import smtplib
import socket
import ssl
import sys
import time
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import urlsplit

LIMIT = 512 * 1024
TIMEOUT = 15
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9.:_-]{0,127}")
LABEL = re.compile(r"[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?", re.I)


def require(condition):
    if not condition:
        raise ValueError("invalid input")


def text(value, limit):
    require(isinstance(value, str) and value.strip() and len(value) <= limit)
    require(value.replace("　", " ").isprintable())
    return value


def unique(pairs):
    obj = dict(pairs)
    require(len(pairs) == len(obj))
    return obj


def parse(raw):
    require(len(raw) <= LIMIT)
    event = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(event, dict) and set(event) == {"id", "type", "title", "articles"})
    require(ID.fullmatch(text(event["id"], 128)))
    require(event["type"] in ("article.selected", "edition.ready"))
    text(event["title"], 300)
    items = event["articles"]
    require(isinstance(items, list) and 1 <= len(items) <= 100)
    require(event["type"] != "article.selected" or len(items) == 1)
    ids = set()
    for a in items:
        require(isinstance(a, dict) and set(a) == {"id", "title", "source", "url", "starred", "highlighted"})
        require(ID.fullmatch(text(a["id"], 128)) and a["id"] not in ids)
        ids.add(a["id"])
        text(a["source"], 200)
        text(a["title"], 500)
        link = text(a["url"], 2048)
        url = urlsplit(link)
        require(url.scheme in ("http", "https") and url.hostname and url.username is None)
        require("\\" not in link and not any(c.isspace() for c in link))
        require(isinstance(a["starred"], bool) and isinstance(a["highlighted"], bool))
        require(not (a["starred"] and a["highlighted"]))
    return event


def env(name):
    return text(os.environ["YOMU_" + name], 4096)


def hostname(host):
    # Only configured, fully qualified DNS names. No address literals or search domains.
    labels = host.lower().split(".")
    require(len(host) <= 253 and len(labels) > 1 and all(LABEL.fullmatch(x) for x in labels))
    require(labels[-1].isalpha() and labels[-1] not in {"localhost", "local", "internal", "lan", "home", "arpa"})
    return host.lower()


def public_tls(host, port, context):
    # Check every answer, then dial a checked socket address directly. No second lookup.
    addresses = socket.getaddrinfo(host + ".", port, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    require(addresses)
    for _, _, _, _, sockaddr in addresses:
        ip = ipaddress.ip_address(sockaddr[0])
        require(ip.is_global and not ip.is_multicast and not ip.is_reserved)
        if ip.version == 6:
            require(ip in ipaddress.ip_network("2000::/3") and ip.sixtofour is None and ip.teredo is None)
        else:
            require(ip not in ipaddress.ip_network("192.0.0.0/24"))
    family, kind, proto, _, addr = addresses[0]
    with socket.socket(family, kind, proto) as sock:
        sock.settimeout(TIMEOUT)
        sock.connect(addr)
        require(sock.getpeername()[0] == addr[0])
        return context.wrap_socket(sock, server_hostname=host)


def sign(secret, stamp, raw):
    require(len(secret) >= 32)
    return "v1=" + hmac.new(secret, stamp.encode("ascii") + b"." + raw, "sha256").hexdigest()


class TemporaryRejection(Exception):
    pass


def webhook(event, raw):
    target = env("WEBHOOK_URL")
    require(target.isascii() and "\\" not in target and " " not in target and "#" not in target)
    url = urlsplit(target)
    require(url.scheme == "https" and url.hostname and url.username is None and url.port in (None, 443))
    host = hostname(url.hostname)
    require(url.netloc.lower() in (host, host + ":443"))
    path = (url.path or "/") + ("?" + url.query if url.query else "")
    require(not path.startswith("//"))
    secret = env("WEBHOOK_SECRET").encode("utf-8")
    stamp = str(int(time.time()))
    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Idempotency-Key": event["id"],
        "X-Yomu-Timestamp": stamp,
        "X-Yomu-Signature": sign(secret, stamp, raw),
    }
    # Attach the already authenticated TLS transport. Never fall back to another socket.
    conn = http.client.HTTPConnection(host, 443, timeout=TIMEOUT)
    conn.auto_open = False
    try:
        conn.sock = public_tls(host, 443, ssl.create_default_context())
        conn.request("POST", path, body=raw, headers=headers)
        with conn.getresponse() as response:
            if response.status == 429:
                raise TemporaryRejection()
            require(200 <= response.status < 300)  # Includes no redirect handling.
    finally:
        conn.close()


class OwnerSMTP(smtplib.SMTP_SSL):
    def _get_socket(self, host, port, timeout):
        return public_tls(host, port, self.context)


def mailbox(address):
    require(address.isascii() and len(address) <= 254 and address.count("@") == 1)
    user, domain = address.split("@")
    require(re.fullmatch(r"[A-Za-z0-9_+.-]{1,64}", user) and ".." not in user and not user.startswith(".") and not user.endswith("."))
    hostname(domain)
    return address


def message(event, sender, owner):
    msg = EmailMessage()
    msg["From"], msg["To"] = sender, owner
    msg["Subject"] = "[yomu] " + event["title"]
    msg["Date"] = email.utils.formatdate(localtime=True)
    key = hashlib.sha256(event["id"].encode("ascii")).hexdigest()[:32]
    msg["Message-ID"] = "<yomu." + key + "@" + sender.split("@")[1] + ">"
    blocks = []
    for item in event["articles"]:
        tags = ("★ " if item["starred"] else "") + ("【注目】" if item["highlighted"] else "")
        blocks.append(tags + item["title"] + "\n" + item["source"] + "\n" + item["url"])
    msg.set_content("\n\n".join(blocks), charset="utf-8", cte="base64")
    return msg


def email_owner(event):
    sender, owner = mailbox(env("SMTP_FROM")), mailbox(env("OWNER_EMAIL"))
    host = hostname(env("SMTP_HOST"))
    user, password = env("SMTP_USER"), env("SMTP_PASSWORD")
    msg = message(event, sender, owner)
    with OwnerSMTP(host, 465, timeout=TIMEOUT, context=ssl.create_default_context()) as smtp:
        smtp.login(user, password)
        smtp.send_message(msg, from_addr=sender, to_addrs=[owner])


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("event", type=Path)
    cli.add_argument("--channel", required=True, choices=("email", "webhook"))
    cli.add_argument("--send", action="store_true", help="Perform one real delivery to the configured destination.")
    args = cli.parse_args(argv)
    try:
        with args.event.open("rb") as f:
            raw = f.read(LIMIT + 1)
        event = parse(raw)
    except Exception:
        print("イベントを読み取れません。入力形式を確認してください。", file=sys.stderr)
        return 2

    if not args.send:
        print(f"dry-run {args.channel} {event['type']} {len(event['articles'])} 件（通信なし）")
        return 0
    try:
        if args.channel == "webhook":
            webhook(event, raw)
        else:
            email_owner(event)
    except Exception:
        # Server responses, paths and exception messages may contain secrets.
        print("受理を確認できません。設定と受信先の記録を確認してください。", file=sys.stderr)
        return 1
    print("送信先が受理しました。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
