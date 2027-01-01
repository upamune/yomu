// tagpr is the sole creator of tags and Releases. Only complete a matching draft.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, lstatSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const repo = "upamune/yomu";
const gh = (...args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).trim();
const api = (endpoint, ...args) =>
  JSON.parse(gh("api", "repos/" + repo + endpoint, ...args));

export function manifest(version, dir) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = version.split(".").map(Number);
  const code = major * 1000000 + minor * 1000 + patch;
  const names = [
    "yomu-" + version + "-" + code + ".apk",
    "yomu-" + version + "-chrome.zip",
    "yomu-" + version + "-firefox.zip",
    "yomu-" + version + "-macos-universal.zip",
    "yomu-" + version + "-ios-unsigned.ipa",
    ...["linux-arm64", "linux-x86_64", "macos-arm64"].map(
      (platform) => "yomu-engine-" + version + "-" + platform + ".tar.gz",
    ),
  ].sort();
  assert.deepEqual(
    readdirSync(dir)
      .filter((n) => n !== "SHA256SUMS")
      .sort(),
    names,
    "Missing or unexpected release assets",
  );
  const digest = (name) => {
    const path = join(dir, name);
    const info = lstatSync(path);
    assert(info.isFile() && info.size > 0);
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  const assets = new Map(names.map((name) => [name, digest(name)]));
  writeFileSync(
    join(dir, "SHA256SUMS"),
    Array.from(assets, ([name, hash]) => hash + "  " + name + "\n").join(""),
  );
  assets.set("SHA256SUMS", digest("SHA256SUMS"));
  return assets;
}

export function checkAssets(release, assets) {
  assert.equal(release.assets.filter((a) => a.name.endsWith(".apk")).length, 1);
  for (const [name, digest] of assets) {
    const asset = release.assets.find((a) => a.name === name);
    assert.equal(asset?.state, "uploaded", name);
    assert.equal(asset?.digest, "sha256:" + digest, name);
  }
}

async function publish(tag) {
  const version = readFileSync("VERSION", "utf8").trim();
  const dir = ".local/release-assets";
  const assets = manifest(version, dir);
  if (tag === "--check") {
    console.log("Verified", assets.size, "assets. No upload.");
    return;
  }
  assert.equal(tag, "v" + version);
  const sha = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const verifyRef = () =>
    assert.equal(
      api("/commits/" + tag).sha,
      sha,
      "Tag does not point to this checkout",
    );
  verifyRef();
  let release;
  for (let i = 0; i < 12; i++) {
    // The tag push can arrive before the draft exists. Never create a second Release.
    release = api("/releases?per_page=100").find((r) => r.tag_name === tag);
    if (release) break;
    await sleep(5000);
  }
  assert(release, "No tagpr draft. Check the tagpr run before retrying.");
  const endpoint = "/releases/" + release.id;
  if (!release.draft) {
    checkAssets(release, assets);
    console.log("Already published and verified", tag);
    return;
  }
  const latest = api("/releases/latest").tag_name;
  assert(
    tag.localeCompare(latest, "en", { numeric: true }) > 0,
    "Refusing to replace a newer release",
  );
  assert(!release.prerelease);
  assert(
    !release.assets.some((a) => a.name.endsWith(".apk") && !assets.has(a.name)),
  );
  const files = Array.from(assets, ([name]) => join(dir, name));
  gh("release", "upload", tag, "--repo", repo, "--clobber", ...files);
  const uploaded = api(endpoint);
  assert(uploaded.draft && uploaded.tag_name === tag);
  checkAssets(uploaded, assets);
  verifyRef();
  const notes = [
    "Chrome は chrome.zip を展開し、chrome://extensions のデベロッパーモードで「パッケージ化されていない拡張機能を読み込む」を選びます。",
    "Firefox は about:debugging の「この Firefox」から firefox.zip を一時的に読み込めます（未署名、再起動まで）。",
    "Android は Obtainium に https://github.com/" +
      repo +
      " を登録すると更新できます。",
    "macOS は Universal 版（アドホック署名・未公証）です。iOS は端末用に再署名が必要な未署名 IPA です。",
    "yomu-engine はホスト用の判定・解析バイナリです。各ファイルの SHA-256 は SHA256SUMS で確認できます。",
    uploaded.body || "",
  ].join("\n\n");
  const live = api(
    endpoint,
    "--method",
    "PATCH",
    "-F",
    "draft=false",
    "-f",
    "make_latest=true",
    "-f",
    "name=yomu " + tag,
    "-f",
    "body=" + notes,
  );
  assert(!live.draft && live.tag_name === tag);
  checkAssets(live, assets);
  console.log("Published", live.html_url);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await publish(process.argv[2]);
