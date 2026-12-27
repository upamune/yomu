// Run on the signing machine. No keystore, token or password enters Gradle.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const repo = "upamune/yomu";
const signer =
  "f18d0a3eb702026d72559f1cb14a2838e9f7d3aceb0f48948bdc945ba928f614";
const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = join(root, "apps/android");
const output = join(root, ".local/release-assets");
const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  join(homedir(), "Library/Android/sdk");
const tools = join(sdk, "build-tools/36.0.0");
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { cwd: root, encoding: "utf8" }).trim();

const api = (endpoint) =>
  JSON.parse(run("gh", "api", "repos/" + repo + endpoint));
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
function inspect(file) {
  const manifest = run(join(tools, "aapt"), "dump", "badging", file);
  const id =
    /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(
      manifest,
    );
  assert(id && id[1] === "app.yomu", "Expected app.yomu");
  assert(
    !manifest.includes("application-debuggable"),
    "Cannot publish a debuggable APK",
  );
  assert.match(id[3], /^\d+\.\d+\.\d+$/);
  const certificates = run(
    join(tools, "apksigner"),
    "verify",
    "--print-certs",
    file,
  );
  const digests = [
    ...certificates.matchAll(
      /Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)/g,
    ),
  ].map((m) => m[1]);
  assert.deepEqual(digests, [signer], "Unexpected signing certificate");
  run(join(tools, "zipalign"), "-c", "-P", "16", "4", file);
  return { version: id[3], code: Number(id[2]) };
}
function verifyPublished(release) {
  const assets = release.assets.filter((a) => a.name.endsWith(".apk"));
  assert.equal(assets.length, 1);
  const apk = assets[0];
  const temp = join(root, ".local/published.apk");
  run(
    "gh",
    "release",
    "download",
    release.tag_name,
    "--repo",
    repo,
    "--pattern",
    apk.name,
    "--output",
    temp,
    "--clobber",
  );
  assert.equal("sha256:" + hash(temp), apk.digest);
  const meta = inspect(temp);
  assert.equal(release.tag_name, "v" + meta.version);
  console.log("Verified", release.tag_name, apk.browser_download_url);
  return { ...meta, sha: hash(temp) };
}
const mode = process.argv[2] || "--build";
assert(
  process.argv.length <= 3 && ["--build", "--verify", "--sign"].includes(mode),
  "Use --build, --sign or --verify",
);
mkdirSync(output, { recursive: true, mode: 0o700 });
if (mode === "--verify") {
  verifyPublished(api("/releases/latest"));
  process.exit(0);
}
if (mode === "--build")
  execFileSync(
    "./gradlew",
    [
      "--no-daemon",
      "-PwithHost",
      ":app:testDebugUnitTest",
      ":app:lintDebug",
      ":app:assembleRelease",
    ],
    { cwd: dir, env: { ...process.env, ANDROID_HOME: sdk }, stdio: "inherit" },
  );
const release = join(dir, "app/build/outputs/apk/release");
const { elements } = JSON.parse(
  readFileSync(join(release, "output-metadata.json")),
);
assert.equal(elements.length, 1);
const { versionCode: code, versionName: version, outputFile } = elements[0];
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(version, readFileSync(join(root, "VERSION"), "utf8").trim());
const [major, minor, patch] = version.split(".").map(Number);
assert.equal(code, major * 1_000_000 + minor * 1_000 + patch);
if (process.env.TAG) assert.equal(process.env.TAG, "v" + version);
const file = join(output, "yomu-" + version + "-" + code + ".apk");
const key =
  process.env.YOMU_ANDROID_KEYSTORE ||
  join(homedir(), ".android/yomu/release.p12");
assert(!(statSync(key).mode & 0o077), "Limit access to the release keystore");
const password = process.env.YOMU_ANDROID_PASSWORD_FILE
  ? readFileSync(process.env.YOMU_ANDROID_PASSWORD_FILE)
  : execFileSync("/usr/bin/security", [
      "find-generic-password",
      "-a",
      "yomu",
      "-s",
      "app.yomu.release",
      "-w",
    ]);
try {
  execFileSync(
    join(tools, "apksigner"),
    [
      "sign",
      "--ks",
      key,
      "--ks-key-alias",
      "yomu",
      "--ks-pass",
      "stdin",
      "--v4-signing-enabled",
      "false",
      "--out",
      file,
      join(release, outputFile),
    ],
    { input: password },
  );
} finally {
  password.fill(0);
}
assert.deepEqual(inspect(file), { code, version });
const sha = hash(file);
console.log(file, "SHA-256", sha);
