"""Build a login job without inheriting the shell's API keys or delivery settings."""
from pathlib import Path
import os
import plistlib
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_runtime import CLIENTS, location, manage

stage = Path(sys.argv[1])
agent = Path(sys.argv[2])
model = sys.argv[3]
root = stage.parent
args = [
    "/usr/bin/env", "-i", "PATH=/usr/bin:/bin", f"HOME={Path.home()}",
    f"YOMU_PYTHON={stage / 'python/bin/python3'}", "NODE_ENV=local", "YOMU_LOCAL_WEB=1", "YOMU_BIND=127.0.0.1",
    "PORT=43189", "YOMU_ORIGIN=http://127.0.0.1:43189",
    f"YOMU_DB={root / 'library.sqlite'}", f"YOMU_LOCAL_OLLAMA_MODEL={model}",
]

# Resolve trusted installation locations once. Do not run shims or search a
# request-controlled working directory. An empty override disables discovery.
def client(provider, variable, mise=None):
    command = CLIENTS[provider][0]
    override = os.environ.get(variable)
    if override == "":
        return
    if override:
        launcher, _, _ = manage(provider, "update", override)
        args.append(f"{variable}={launcher}")
        return
    if not mise:
        return
    paths = [
        Path.home() / ".local/bin" / command,
        Path.home() / ".local/share/mise/installs" / mise,
        Path("/opt/homebrew/bin") / command,
        Path("/usr/local/bin") / command,
    ]
    source = next((file for file in paths if file.is_file() and os.access(file, os.X_OK)), None)
    if source or (location(provider) / "versions.json").exists():
        launcher, _, _ = manage(provider, source=source)
        args.append(f"{variable}={launcher}")


client("chatgpt", "YOMU_CODEX_CLI", "npm-openai-codex/latest/bin/codex")
client("claude", "YOMU_CLAUDE_CLI", "claude/latest/claude")
client("gemini", "YOMU_AGY_CLI", "agy/latest/agy")
client("ollama-cloud", "YOMU_OLLAMA_CLI")
for variable in ("YOMU_WHISPER_MODEL", "YOMU_WHISPER_CLI", "YOMU_FFMPEG"):
    if os.environ.get(variable):
        args.append(f"{variable}={os.environ[variable]}")
if os.environ.get("YOMU_GEMINI_MODEL"):
    args.append("YOMU_GEMINI_MODEL=" + os.environ["YOMU_GEMINI_MODEL"])
args.extend([str(stage / "node/bin/node"), "services/host/main.ts"])
with agent.open("wb") as stream:
    plistlib.dump(dict(
        Label=agent.stem, WorkingDirectory=str(stage), ProgramArguments=args,
        KeepAlive=True, RunAtLoad=True, ThrottleInterval=10,
        ProcessType="Standard", Umask=0o077, StandardErrorPath=str(root / "host.log"),
    ), stream)
