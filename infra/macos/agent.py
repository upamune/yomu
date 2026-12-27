"""Build a login job without inheriting the shell's API keys or delivery settings."""
from pathlib import Path
import os
import plistlib
import sys

stage = Path(sys.argv[1])
agent = Path(sys.argv[2])
model = sys.argv[3]
root = stage.parent
args = [
    "/usr/bin/env", "-i", "PATH=/usr/bin:/bin", f"HOME={Path.home()}",
    "NODE_ENV=local", "YOMU_LOCAL_WEB=1", "YOMU_BIND=127.0.0.1",
    "PORT=43189", "YOMU_ORIGIN=http://127.0.0.1:43189",
    f"YOMU_DB={root / 'library.sqlite'}", f"YOMU_LOCAL_OLLAMA_MODEL={model}",
]

# Resolve trusted installation locations once. Do not run shims or search a
# request-controlled working directory. An empty override disables discovery.
def client(variable, command, mise):
    override = os.environ.get(variable)
    if override == "":
        return
    paths = [
        Path.home() / ".local/bin" / command,
        Path.home() / ".local/share/mise/installs" / mise,
        Path("/opt/homebrew/bin") / command,
        Path("/usr/local/bin") / command,
    ]
    for file in [Path(override)] if override else paths:
        if file.is_absolute() and file.is_file() and os.access(file, os.X_OK):
            args.append(f"{variable}={file}")
            return
    if override:
        raise SystemExit(f"{variable} に実行ファイルの絶対パスを指定してください。")


client("YOMU_CODEX_CLI", "codex", "npm-openai-codex/latest/bin/codex")
client("YOMU_CLAUDE_CLI", "claude", "claude/latest/claude")
client("YOMU_AGY_CLI", "agy", "agy/latest/agy")
if os.environ.get("YOMU_GEMINI_MODEL"):
    args.append("YOMU_GEMINI_MODEL=" + os.environ["YOMU_GEMINI_MODEL"])
args.extend([str(stage / "node/bin/node"), "services/host/main.ts"])
with agent.open("wb") as stream:
    plistlib.dump(dict(
        Label=agent.stem, WorkingDirectory=str(stage), ProgramArguments=args,
        KeepAlive=True, RunAtLoad=True, ThrottleInterval=10,
        ProcessType="Standard", Umask=0o077, StandardErrorPath=str(root / "host.log"),
    ), stream)
