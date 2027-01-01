import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifest, checkAssets } from "../infra/release/publish.mjs";
test("publish requires all platforms, one Obtainium APK and matching remote digests", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yomu-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const create = (name) => writeFileSync(join(dir, name), "fixture");
  for (const file of [
    "yomu-1.2.3-ios-unsigned.ipa",
    "yomu-1.2.3-macos-universal.zip",
    ...["linux-arm64", "linux-x86_64", "macos-arm64"].map(
      (p) => "yomu-engine-1.2.3-" + p + ".tar.gz",
    ),
  ])
    create(file);
  assert.throws(() => manifest("1.2.3", dir));
  create("yomu-1.2.3-1002003.apk");
  assert.throws(() => manifest("1.2.3", dir));
  create("yomu-1.2.3-chrome.zip");
  assert.throws(() => manifest("1.2.3", dir));
  create("yomu-1.2.3-firefox.zip");
  const assets = manifest("1.2.3", dir);
  assert.equal(assets.size, 9);
  const remote = {
    assets: Array.from(assets, ([name, sha]) => ({
      name,
      state: "uploaded",
      digest: "sha256:" + sha,
    })),
  };
  checkAssets(remote, assets);
  remote.assets[0].digest = "sha256:wrong";
  assert.throws(() => checkAssets(remote, assets));
  create("debug.apk");
  assert.throws(() => manifest("1.2.3", dir));
});
