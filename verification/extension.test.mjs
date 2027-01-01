import { test } from "node:test";
import assert from "node:assert/strict";
import {
  destination,
  pageURL,
  permission,
} from "../apps/extension/src/urls.js";

test("Extension grants only the chosen host and keeps the exact port for requests", () => {
  assert.equal(
    destination("https://Reader.example.org/"),
    "https://reader.example.org",
  );
  assert.equal(destination("http://127.0.0.1:4318"), "http://127.0.0.1:4318");
  assert.deepEqual(permission("http://localhost:4318"), {
    origins: ["http://localhost/*"],
  });
  for (const invalid of [
    "",
    "http://reader.example.org",
    "https://*.example.org",
    "https://reader.example.org/path",
    "https://reader.example.org/?secret",
    "https://someone@reader.example.org",
    "chrome://extensions",
  ]) {
    assert.equal(destination(invalid), null);
  }
});

test("Extension skips private links, strips fragments and respects the save limit", () => {
  const origin = "https://reader.example.org";
  const page = "https://example.org/article";
  assert.equal(pageURL(page + "?part=2#note", origin), page + "?part=2");
  assert.equal(pageURL(page.padEnd(2048, "x"), origin)?.length, 2048);
  for (const url of [
    undefined,
    origin + "/?view=saved",
    "file:///article.pdf",
    "javascript:void(0)",
    "chrome://newtab",
    "http://127.0.0.1/",
    "https://user@example.org/",
    page + "?TOKEN=fixture",
    page + "?X-Amz-Signature=fixture",
    page + "?code=fixture",
    page.padEnd(2049, "x"),
  ])
    assert.equal(pageURL(url, origin), null);
});
