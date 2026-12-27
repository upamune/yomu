#!/usr/bin/env python3
"""Run signed-in CLI clients next to a local Compose installation."""

import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[2]
config = Path.home() / ".config/yomu-ai"
units = Path.home() / ".config/systemd/user"
clients = {
    "chatgpt": ("YOMU_CODEX_CLI", "codex"),
    "claude": ("YOMU_CLAUDE_CLI", "claude"),
    "gemini": ("YOMU_AGY_CLI", "agy"),
    "ollama-cloud": ("YOMU_OLLAMA_CLI", "ollama"),
}


def binary(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"{name} が見つかりません")
    return os.path.abspath(path)


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    os.replace(f.name, path)


def install():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("providers", nargs="+", choices=[*clients, "ollama"])
    parser.add_argument("--model", default="qwen2.5:1.5b")
    parser.add_argument("--cloud-model", default="glm-5.2:cloud")
    args = parser.parse_args()
    os.umask(0o077)
    compose = ["docker", "compose", "exec", "-T", "host", "node"]
    enabled = json.loads(
        subprocess.check_output(
            [
                *compose,
                "--input-type=module",
                "-e",
                'import {enabled} from "./services/ai/chat.ts"; console.log(JSON.stringify(enabled()))',
            ],
            cwd=root,
        )
    )
    endpoint = subprocess.check_output(
        ["docker", "compose", "port", "proxy", "8080"], cwd=root, text=True
    ).strip()
    if (
        not endpoint.startswith("127.0.0.1:")
        or not endpoint.removeprefix("127.0.0.1:").isdigit()
    ):
        raise SystemExit("Compose の proxy を 127.0.0.1 で起動してください")
    common = {
        "YOMU_NODE": binary("node"),
        "YOMU_BRIDGE": str(root / "services/ai/bridge.ts"),
        "YOMU_ORIGIN": "http://" + endpoint,
    }
    subprocess.run(
        [
            common["YOMU_NODE"],
            "--input-type=module",
            "-e",
            'import "zod"; import "./services/ai/subscription.ts"',
        ],
        cwd=root,
        check=True,
    )
    configs = {}
    for provider in args.providers:
        if provider not in enabled:
            raise SystemExit(f"{provider} をホストで有効にしてください")
        env = common.copy()
        if provider in clients:
            key, name = clients[provider]
            env[key] = binary(name)
        if provider in ("ollama", "ollama-cloud"):
            cloud = provider == "ollama-cloud"
            model = args.cloud_model if cloud else args.model
            env["YOMU_OLLAMA_CLOUD_MODEL" if cloud else "YOMU_MODEL"] = model
            subprocess.run(
                [
                    common["YOMU_NODE"],
                    "--input-type=module",
                    "-e",
                    (
                        'import {verifyLocalModel, verifyCloudModel} from "./services/ai/ollama.ts";'
                        'await (process.argv[1] === "ollama" ? verifyLocalModel : verifyCloudModel)(process.argv[2])'
                    ),
                    "--",
                    provider,
                    model,
                ],
                cwd=root,
                check=True,
            )
        configs[provider] = env

    config.mkdir(mode=0o700, parents=True, exist_ok=True)
    units.mkdir(parents=True, exist_ok=True)
    unit = "yomu-ai@.service"
    write(units / unit, Path(__file__).with_name(unit).read_bytes())
    ctl = ["systemctl", "--user"]
    subprocess.run([*ctl, "daemon-reload"], check=True)
    for provider, env in configs.items():
        credential = config / f"{provider}.json"
        if not credential.exists():
            raw = subprocess.check_output(
                [
                    *compose,
                    "services/host/admin.ts",
                    "bridge",
                    "linux-" + provider,
                    provider,
                ],
                cwd=root,
            )
            result = json.loads(raw)
            if not result.get("token") or not result.get("deviceId"):
                raise SystemExit("登録に失敗しました")
            write(credential, raw)
        data = "".join(
            f"{key}={json.dumps(value, ensure_ascii=False)}\n"
            for key, value in env.items()
        )
        write(config / f"{provider}.env", data.encode())
        name = f"yomu-ai@{provider}.service"
        subprocess.run([*ctl, "enable", name], check=True)
        subprocess.run([*ctl, "restart", name], check=True)


if __name__ == "__main__":
    install()
