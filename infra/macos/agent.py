"""Build a login job without inheriting the shell's API keys or delivery settings."""
from pathlib import Path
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
    str(stage / "node/bin/node"), "services/host/main.ts",
]
with agent.open("wb") as stream:
    plistlib.dump(dict(
        Label=agent.stem, WorkingDirectory=str(stage), ProgramArguments=args,
        KeepAlive=True, RunAtLoad=True, ThrottleInterval=10,
        ProcessType="Standard", Umask=0o077, StandardErrorPath=str(root / "host.log"),
    ), stream)
