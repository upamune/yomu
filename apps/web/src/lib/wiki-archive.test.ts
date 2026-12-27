import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { wikiArchive } from "./wiki-archive";

describe("Wiki ZIP", () => {
  it("preserves nested Markdown paths and Japanese text", async () => {
    const blob = await wikiArchive({
      "wiki/topics/旅.md": "海",
      "AGENTS.md": "案内",
    });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));

    expect(strFromU8(files["wiki/topics/旅.md"])).toBe("海");
    expect(Object.keys(files)).toHaveLength(2);
  });

  it.each([
    "/a.md",
    "C:/a.md",
    "a:b.md",
    "a\0b.md",
    "a\\b.md",
    "./a.md",
    "a//b.md",
    "../a.md",
    "a.txt",
    "a.md/",
  ])("rejects the entire archive for %j", async (name) => {
    await expect(
      wikiArchive({ "index.md": "ok", [name]: "bad" })
    ).rejects.toThrow("ファイル名");
  });
});
