"""Exercise the installed launcher without a real login or network."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MANAGER = Path(__file__).resolve().parents[1] / "infra/ai_runtime.py"


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.env = dict(HOME=temp.name, PATH=temp.name + ":/usr/bin:/bin", PRIVATE_KEY="do-not-copy")
        self.cli = self.home / "claude"
        self.source("1.0.0")
        self.run_cli = Path(self.manage("install").stdout.strip())
        self.root = self.run_cli.parent

    def source(self, version, flags="--setting-sources --json-schema --no-session-persistence"):
        self.cli.write_text(f"""#!/bin/sh
case "$1" in
  --version) test -z "$PRIVATE_KEY" && test "$HOME" != "{self.home}" || exit 2
             echo '{version} (Claude Code)' ;;
  --help) echo '{flags}' ;;
  *) printf '%s %s %s %s' '{version}' "$HOME" "$DISABLE_AUTOUPDATER" "$1";;
esac
""")
        self.cli.chmod(0o700)

    def manage(self, action, provider="claude", check=True):
        return subprocess.run([sys.executable, "-I", MANAGER, action, provider],
                              env=self.env, check=check, capture_output=True, text=True)

    def launch(self):
        return subprocess.check_output([self.run_cli, "a b"], env=self.env, text=True)

    def test_deleted_source_and_concurrent_repair(self):
        self.cli.unlink()
        shutil.rmtree(self.root / "live")
        with ThreadPoolExecutor(4) as pool:
            result = list(pool.map(lambda _: self.launch(), range(4)))
        self.assertEqual(result, [f"1.0.0 {self.home} 1 a b"] * 4)
        live = next((self.root / "live").glob("*/bin/claude"))
        live.write_bytes(live.read_bytes().replace(b"1.0.0", b"7.0.0"))
        self.assertTrue(self.launch().startswith("1.0.0"))
        self.run_cli.unlink()
        self.manage("install")
        self.assertTrue(self.launch().startswith("1.0.0"))
        self.assertNotIn("do-not-copy", (self.root / "versions.json").read_text())

    def test_incompatible_update_and_two_version_rollback(self):
        self.source("1.1.0", "--bad-option")
        self.assertNotEqual(self.manage("update", check=False).returncode, 0)
        self.assertTrue(self.launch().startswith("1.0.0"))
        for version in ("2.0.0", "3.0.0", "3.0.0"):
            self.source(version)
            self.manage("update")
        self.assertEqual(len(list((self.root / "live").iterdir())), 2)
        self.manage("rollback")
        self.assertTrue(self.launch().startswith("2.0.0"))
        self.manage("rollback")
        for file in self.root.glob("*/3.0.0-*/bin/claude"):
            file.unlink()
        self.assertTrue(self.launch().startswith("2.0.0"))
        for file in self.root.glob("*/2.0.0-*/bin/claude"):
            file.unlink()
        self.assertNotEqual(subprocess.run([self.run_cli], env=self.env, capture_output=True).returncode, 0)

    def test_npm_codex_keeps_native_helpers(self):
        import platform
        arch = {"arm64": "aarch64"}.get(platform.machine(), platform.machine())
        target = arch + ("-apple-darwin" if sys.platform == "darwin" else "-unknown-linux-musl")
        pkg = self.home / "npm"
        vendor = pkg / "vendor" / target
        (vendor / "bin").mkdir(parents=True)
        (vendor / "codex-path").mkdir()
        (pkg / "bin").mkdir()
        shim = pkg / "bin/codex.js"
        shim.write_text("invalid shim")
        shim.chmod(0o700)
        (self.home / "codex").symlink_to(shim)
        (vendor / "bin/codex").write_text("""#!/bin/sh
case "$1" in
--version) echo 'codex-cli 1.2.3';;
exec) echo '--sandbox --output-schema --output-last-message';;
*) rg;;
esac
""")
        (vendor / "bin/codex").chmod(0o700)
        (vendor / "codex-path/rg").write_text("#!/bin/sh\necho ok\n")
        (vendor / "codex-path/rg").chmod(0o700)
        (vendor / "codex-package.json").write_text("{}")
        run = Path(self.manage("install", "chatgpt").stdout.strip())
        shutil.rmtree(pkg)
        next(run.parent.glob("live/*/codex-path/rg")).unlink()
        self.assertEqual(subprocess.check_output([run], env=self.env, text=True), "ok\n")


if __name__ == "__main__":
    unittest.main()
