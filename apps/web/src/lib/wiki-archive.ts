function safePath(name: string) {
  return (
    name.endsWith(".md") &&
    name
      .split("/")
      .every(
        (part) =>
          part !== "" &&
          part !== "." &&
          part !== ".." &&
          !part.includes(":") &&
          !part.includes("\\") &&
          !part.includes("\0")
      )
  );
}

export async function wikiArchive(files: Record<string, string>) {
  const entries = Object.entries(files);
  if (!entries.every(([name]) => safePath(name))) {
    throw new Error("Wiki のファイル名が不正です");
  }
  const { strToU8, zipSync } = await import("fflate");
  const values = entries.map(([name, content]) => [name, strToU8(content)]);
  return new Blob([Uint8Array.from(zipSync(Object.fromEntries(values)))], {
    type: "application/zip",
  });
}
