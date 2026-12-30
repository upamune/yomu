"""Read public subtitles only. No accounts, user configs or media downloads."""

import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

WHEEL = "https://files.pythonhosted.org/packages/c8/b0/648ddb4e9c0a03af66f85e363f8034def1ca281c48e73118238e00676299/yt_dlp-2026.12.12-py3-none-any.whl"
SHA256 = "76b13e5485f34841bf10807be1103bb9d8e0551c0aef9aedbfd0e8eb69d9d974"
tool = Path(__file__).resolve().parents[2] / ".local" / "yt-dlp.whl"


def verified(data):
    return hashlib.sha256(data).hexdigest() == SHA256


def install():
    if tool.exists() and verified(tool.read_bytes()):
        return
    tool.parent.mkdir(exist_ok=True)
    with urllib.request.urlopen(WHEEL, timeout=45) as response:
        data = response.read(8 << 20)
    if not verified(data):
        raise ValueError("yt-dlp checksum mismatch")
    with tempfile.NamedTemporaryFile(dir=tool.parent, delete=False) as out:
        out.write(data)
        os.fchmod(out.fileno(), 0o644)
    os.replace(out.name, tool)


def tracks(info):
    # Avoid machine translations of a track. Prefer original audio, then
    # Japanese/English for multilingual uploads. Prefer manual for a tie.
    options = []
    for automatic, key in enumerate(("subtitles", "automatic_captions")):
        for code, formats in (info.get(key) or {}).items():
            if code == "live_chat":
                continue
            for item in formats:
                if item["ext"] != "json3" or "tlang=" in item["url"]:
                    continue
                lang = re.sub(r"-[a-zA-Z0-9_]{8,}$", "", code.removesuffix("-orig"))
                preferred = [info.get("language"), "ja", "en"]
                rank = preferred.index(lang) if lang in preferred else len(preferred)
                options.append((rank, automatic, lang, item["url"]))
                break
    return sorted(set(options))


def read(video_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id) or not verified(tool.read_bytes()):
        raise ValueError()
    sys.path.insert(0, str(tool))
    from yt_dlp import YoutubeDL
    from urllib.parse import urlsplit, parse_qs

    with YoutubeDL({
        "quiet": True, "no_warnings": True, "cachedir": False, "noplaylist": True,
        "skip_download": True, "socket_timeout": 10, "extractor_retries": 1,
        "js_runtimes": {}, "remote_components": set(), "ignore_no_formats_error": True,
        "extractor_args": {"youtube": {"skip": ["dash", "hls", "translated_subs"]}},
    }) as client:
        info = client.extract_info("https://www.youtube.com/watch?v=" + video_id,
                                   download=False, ie_key="Youtube")
        if info.get("id") != video_id or info.get("availability") in ("private", "needs_auth", "subscriber_only"):
            raise ValueError()
        result = {"title": info["title"][:500], "author": (info.get("channel") or "")[:200],
                  "description": (info.get("description") or "")[:5000], "cues": []}
        options = tracks(info)
        for _, automatic, lang, url in options[:3]:
            parsed = urlsplit(url)
            if (parsed.scheme != "https" or parsed.netloc != "www.youtube.com" or
                    parsed.path != "/api/timedtext" or parse_qs(parsed.query).get("v") != [video_id]):
                continue
            try:
                with client.urlopen(url) as response:
                    raw = response.read((4 << 20) + 1)
                if len(raw) > 4 << 20:
                    continue
                events = json.loads(raw)["events"]
                cues = [[event["tStartMs"], "".join(s.get("utf8", "") for s in event["segs"]).strip()]
                        for event in events if event.get("segs")]
                cues = [pair for pair in cues if pair[1]]
            except (ValueError, KeyError, OSError):
                continue
            if cues:
                return dict(result, cues=cues, language=lang, automatic=bool(automatic))
        if options:
            raise ValueError("could not read subtitles")
        return result


if __name__ == "__main__":
    if sys.argv[1] == "--install":
        install()
    else:
        print(json.dumps(read(sys.argv[1]), ensure_ascii=False))
