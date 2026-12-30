#!/usr/bin/python3 -I
"""Install a private, recoverable copy of an operator-provided AI runtime."""

import argparse
import fcntl
import hashlib
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

# Check the CLI surface used by subscription.ts before changing the live version.
CLIENTS = {
    "chatgpt": ("codex", ["exec"], ["--output-schema", "--output-last-message", "--sandbox"]),
    "claude": ("claude", [], ["--json-schema", "--setting-sources", "--no-session-persistence"]),
    "gemini": ("agy", [], ["--no-server", "--print-timeout", "--sandbox"]),
    "ollama-cloud": ("ollama", ["run"], ["--hidethinking", "--nowordwrap", "--truncate"]),
    "node": ("node", [], ["--input-type"]),
}
OS = platform.system().lower()
ARCH = {"arm64": "aarch64", "amd64": "x86_64"}.get(platform.machine(), platform.machine())
DATA = Path.home() / ("Library/Application Support" if OS == "darwin" else ".local/share")
BASE = DATA / "yomu/provider-runtimes"
UPDATES_OFF = {"DISABLE_AUTOUPDATER": "1", "AGY_CLI_DISABLE_AUTO_UPDATE": "true"}


def location(provider):
    return BASE / provider / f"{OS}-{ARCH}"


def executable(provider):
    return Path("bin") / CLIENTS[provider][0]


def source_file(provider, source):
    command = CLIENTS[provider][0]
    path = Path(source or shutil.which(command) or "")
    if not path.is_absolute():
        raise ValueError(f"{command} の実行ファイルを絶対パスで指定してください")
    if path.parent.name == "shims" and path.parent.parent.name == "mise":
        path = Path(subprocess.check_output(["mise", "which", command], text=True).strip())
    path = path.resolve(strict=True)
    if not path.is_file() or not os.access(path, os.X_OK) or BASE in path.parents:
        raise ValueError(f"{command} の配布元を確認してください")
    return path


def bundle(provider, path, target):
    # npm's codex.js dispatches to a platform package. Preserve the native
    # layout (including rg and the sandbox helpers), never the npm shim.
    if provider == "chatgpt" and path.name == "codex.js":
        pkg = path.parents[1]
        arch = {"aarch64": "arm64", "x86_64": "x64"}[ARCH]
        name = f"codex-{OS}-{arch}"
        triple = ARCH + ("-apple-darwin" if OS == "darwin" else "-unknown-linux-musl")
        for base in [pkg / "node_modules/@openai" / name, pkg.parent / name, pkg]:
            vendor = base / "vendor" / triple
            if (vendor / "bin/codex").is_file():
                path = vendor / "bin/codex"
                break
        else:
            raise ValueError("Codex のネイティブパッケージがありません")
    if provider == "chatgpt" and path.parent.name == "bin" and (path.parents[1] / "codex-package.json").is_file():
        for name in ("bin", "codex-package.json", "codex-path", "codex-resources"):
            entry = path.parents[1] / name
            if entry.is_symlink():
                raise ValueError("配布物内のリンクは使用できません")
            if entry.is_dir():
                shutil.copytree(entry, target / name, symlinks=True)
            elif entry.is_file():
                shutil.copy(entry, target / name)
    else:
        (target / "bin").mkdir()
        shutil.copy(path, target / executable(provider))
    for file in target.rglob("*"):
        if file.is_symlink():
            raise ValueError("配布物内のリンクは使用できません")
        file.chmod(0o700 if file.is_dir() or file.stat().st_mode & 0o111 else 0o600)


def probe(provider, path):
    _, subcommand, flags = CLIENTS[provider]
    with tempfile.TemporaryDirectory() as home:
        env = dict(UPDATES_OFF, HOME=home, TMPDIR=home, PATH="/usr/bin:/bin",
                   LANG="en_US.UTF-8", OLLAMA_HOST="http://127.0.0.1:1")

        def run(*args):
            result = subprocess.run([path, *args], cwd=home, env=env, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=25, check=True)
            return result.stdout.decode(errors="replace")

        output = run("--version")
        match = re.search(r"(\d+\.\d+\.\d+)\b", output)
        help_text = run(*subcommand, "--help")
        if not match or not all(flag in help_text for flag in flags):
            raise ValueError(f"{provider} のバージョンまたは必須オプションを確認できません")
        if provider == "node":
            run("--input-type=module", "-e", "import 'node:sqlite'; import {stripTypeScriptTypes} from 'node:module'")
        return match[1]


def tree(path, digest=False):
    """Fast identity for unchanged files, full content digest for any change."""
    result = hashlib.sha256()
    if path.is_symlink() or not path.is_dir():
        raise ValueError("実行環境が見つかりません")
    for file in sorted(path.rglob("*")):
        info = file.lstat()
        if stat.S_ISDIR(info.st_mode):
            continue
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("配布物に通常ファイル以外の項目があります")
        result.update(os.fsencode(file.relative_to(path)) + b"\0")
        result.update(str(info.st_mode).encode() + b"\0")
        if digest:
            sha = hashlib.sha256()
            with file.open("rb") as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    sha.update(block)
            result.update(sha.digest())
        else:
            result.update(str((info.st_dev, info.st_ino, info.st_size, info.st_ctime_ns, info.st_mtime_ns)).encode())
    return result.hexdigest()


def write(path, data, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(data)
        os.fchmod(temp.fileno(), mode)
    os.replace(temp.name, path)


def valid(path, entry, force):
    try:
        identity = tree(path)
        if force or identity != entry.get(path.parent.name):
            if tree(path, digest=True) != entry["digest"]:
                return False
            entry[path.parent.name] = identity
        return True
    except (OSError, ValueError):
        return False


def replicate(source, dest, entry):
    dest.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as stage:
        candidate = Path(stage) / "candidate"
        shutil.copytree(source, candidate, symlinks=True)
        if tree(candidate, digest=True) != entry["digest"]:
            raise ValueError("コピーの SHA-256 が一致しません")
        if os.path.lexists(dest):
            dest.rename(Path(stage) / "damaged")
        candidate.rename(dest)
        entry[dest.parent.name] = tree(dest)


def paths(root, entry):
    key = entry["version"] + "-" + entry["digest"]
    if not re.fullmatch(r"\d+\.\d+\.\d+-[a-f0-9]{64}", key):
        raise ValueError("管理情報が壊れています")
    return root / "live" / key, root / "reserve" / key


def ready(root, provider, entry, force):
    live, reserve = paths(root, entry)
    primary = valid(live, entry, force)
    backup = valid(reserve, entry, force)
    if not primary and not backup:
        return False
    if not primary:
        replicate(reserve, live, entry)
    if not backup:
        replicate(live, reserve, entry)
    if force:
        try:
            return probe(provider, live / executable(provider)) == entry["version"]
        except (ValueError, OSError, subprocess.SubprocessError):
            return False
    return True


def prepare(root, provider, source):
    with tempfile.TemporaryDirectory(dir=root) as stage:
        candidate = Path(stage)
        bundle(provider, source_file(provider, source), candidate)
        digest = tree(candidate, digest=True)
        version = probe(provider, candidate / executable(provider))
        entry = {"version": version, "digest": digest}
        for dest in paths(root, entry):
            if not valid(dest, entry, True):
                replicate(candidate, dest, entry)
        return entry


def manage(provider, action="install", source=None):
    root = location(provider)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    state = root / "versions.json"
    launcher = root / "run"
    with (root / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        before = state.read_bytes() if state.exists() else b"[]"
        entries = json.loads(before)
        if action == "update" or (action == "install" and not entries):
            new = prepare(root, provider, source)
            rollback = next((entry for entry in entries
                             if entry["digest"] != new["digest"] and ready(root, provider, entry, False)), None)
            entries = [new, rollback] if rollback else [new]
        elif action == "exec-failed":
            # Only an OS-level exec failure is safe to repeat. A started
            # provider may already have accepted a billable request.
            if entries and paths(root, entries[0])[0] / executable(provider) == source:
                entries = entries[1:]
            if not entries or not ready(root, provider, entries[0], True):
                raise ValueError("起動できる版がありません")
        elif action == "rollback":
            if len(entries) != 2 or not ready(root, provider, entries[1], True):
                raise ValueError("利用できる旧版がありません")
            entries.reverse()
        else:
            for i, entry in enumerate(entries):
                if ready(root, provider, entry, action != "run" or i != 0):
                    entries = entries[i:]
                    break
            else:
                raise ValueError(f"{provider} を update で再登録してください")
        after = json.dumps(entries).encode()
        if after != before:
            write(state, after)
        if action not in ("run", "exec-failed"):
            write(launcher, Path(__file__).read_bytes(), 0o700)
            keep = {path for entry in entries for path in paths(root, entry)}
            for parent in [root / "live", root / "reserve"]:
                for directory in parent.iterdir():
                    if directory not in keep and re.fullmatch(r"\d+\.\d+\.\d+-[a-f0-9]{64}", directory.name):
                        shutil.rmtree(directory)
        active = paths(root, entries[0])[0]
        return launcher, active / executable(provider), [e["version"] for e in entries]


def main():
    if Path(__file__).name == "run":
        provider = Path(__file__).parents[1].name
        _, binary, _ = manage(provider, "run")
        os.environ.update(UPDATES_OFF)
        path = os.environ.get("PATH", "/usr/bin:/bin")

        def launch(file):
            if provider == "chatgpt":
                os.environ["PATH"] = str(file.parents[1] / "codex-path") + ":" + path
                os.environ["CODEX_MANAGED_BY_NPM"] = "1"
            os.execv(file, [str(file), *sys.argv[1:]])

        try:
            launch(binary)
        except OSError:
            _, fallback, _ = manage(provider, "exec-failed", binary)
            launch(fallback)
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "update", "verify", "rollback"])
    parser.add_argument("provider", choices=list(CLIENTS))
    parser.add_argument("--source", help="absolute path of the installed CLI for update")
    args = parser.parse_args()
    if args.source and args.action != "update":
        parser.error("--source は update で指定してください")
    launcher, _, versions = manage(args.provider, args.action, args.source)
    print(args.provider, " ← ".join(versions), file=sys.stderr)
    print(launcher)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        sys.exit(f"yomu: {error}")
