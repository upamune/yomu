import { ext } from "./browser.js";
import { destination, pageURL, permission } from "./urls.js";

const marked = new Set();
ext.tabs.onRemoved.addListener((tabId) => marked.delete(tabId));
ext.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "loading" || !marked.delete(tabId)) return;
  ext.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  ext.action
    .setTitle({
      tabId,
      title: ext.runtime.getManifest().action.default_title,
    })
    .catch(() => {});
});

ext.runtime.onInstalled.addListener(async ({ reason }) => {
  await ext.contextMenus.removeAll();
  ext.contextMenus.create({
    id: "later",
    title: "リンクを yomu に保存",
    contexts: ["link"],
    targetUrlPatterns: ["https://*/*", "http://*/*"],
  });
  if (reason === "install") await ext.runtime.openOptionsPage();
});

// Runs in the extension's isolated world on yomu only. Browser-managed
// cookies stay on the web origin, including when Access guards the app.
async function post(origin, entry) {
  if (
    location.origin !== origin ||
    !["/", "/offline.js"].includes(location.pathname)
  )
    return { state: "login" };
  const response = await fetch(origin + "/v1/later", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Yomu": "1" },
    credentials: "same-origin",
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify(entry),
  });
  if (
    response.type === "opaqueredirect" ||
    [401, 403].includes(response.status)
  )
    return { state: "login" };
  if (!response.ok)
    return { state: response.status === 400 ? "invalid" : "failed" };
  if (!response.headers.get("content-type")?.includes("application/json"))
    return { state: "login" };
  const { id, saved } = await response.json();
  return saved === true && typeof id === "string" && id
    ? { state: "saved", id }
    : { state: "failed" };
}

// Reuse the open reader without navigating it. Otherwise the existing
// offline.js asset opens as a plain text document without starting
// a second reader, syncing the library or changing the reading position.
async function submit(origin, entry) {
  const tabs = await ext.tabs.query({
    url: permission(origin).origins,
    status: "complete",
  });
  const reader = tabs.find(
    (t) =>
      !t.discarded &&
      t.url &&
      new URL(t.url).origin === origin &&
      new URL(t.url).pathname === "/",
  );
  const bridge = origin + "/offline.js#" + crypto.randomUUID();
  const temporary = reader
    ? null
    : await ext.tabs.create({
        url: bridge,
        active: false,
      });
  const tabId = (reader ?? temporary).id;
  try {
    if (temporary) {
      const deadline = Date.now() + 15000;
      let navigating = false;
      while (true) {
        const tab = await ext.tabs.get(tabId);
        // Firefox can report a complete blank tab before navigation starts.
        if (tab.status === "loading" || tab.pendingUrl) navigating = true;
        if (tab.status === "complete" && !tab.pendingUrl) {
          if (tab.url === bridge) break;
          if (navigating || tab.url) return { state: "login" };
        }
        if (Date.now() > deadline)
          return { state: navigating ? "failed" : "login" };
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    const [frame] = await ext.scripting.executeScript({
      target: { tabId },
      func: post,
      args: [origin, entry],
    });
    return frame?.result ?? { state: "failed" };
  } finally {
    if (temporary) {
      const tab = await ext.tabs.get(tabId).catch(() => null);
      if (
        tab &&
        !tab.active &&
        (!tab.url || tab.url === bridge) &&
        (!tab.pendingUrl || tab.pendingUrl === bridge)
      )
        await ext.tabs.remove(tabId).catch(() => {});
    }
  }
}

const messages = {
  saving: "保存中",
  saved: "あとで読むに保存しました",
  setup: "接続先を設定してください",
  invalid: "公開記事の URL を確認してください",
  login: "yomu にログインしてください",
  failed: "保存できませんでした",
};
async function badge(tabId, state) {
  if (!Number.isInteger(tabId)) return;
  marked.add(tabId);
  const text = state === "saved" ? "✓" : state === "saving" ? "…" : "!";
  await Promise.all([
    ext.action.setBadgeText({ tabId, text }),
    ext.action.setBadgeBackgroundColor({
      tabId,
      color: text === "!" ? "#ad2b1e" : "#23644c",
    }),
    ext.action.setTitle({ tabId, title: "yomu · " + messages[state] }),
  ]).catch(() => {});
}

async function save({ tabId, url, note, expectedOrigin }) {
  const { origin } = await ext.storage.local.get("origin");
  if (
    !origin ||
    destination(origin) !== origin ||
    (expectedOrigin && expectedOrigin !== origin) ||
    !(await ext.permissions.contains(permission(origin)))
  )
    return { state: "setup" };
  const page = pageURL(url, origin);
  if (!page || (note && (typeof note !== "string" || note.length > 1000)))
    return { state: "invalid", origin };
  await badge(tabId, "saving");
  const entry = { url: page, shared: true };
  if (note?.trim()) entry.saveNote = note.trim();
  const result = await submit(origin, entry).catch(() => ({ state: "failed" }));
  return { ...result, origin };
}

async function capture(request) {
  const result = await save(request).catch(() => ({ state: "failed" }));
  await badge(request.tabId, result.state);
  return result;
}

ext.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "later" || !tab?.id) return;
  const result = await capture({ tabId: tab.id, url: info.linkUrl });
  if (result.state === "setup") await ext.runtime.openOptionsPage();
  if (result.state === "login") await ext.tabs.create({ url: result.origin });
});

// The worker owns the request so dismissing the popup won't abort a save.
ext.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.url !== ext.runtime.getURL("popup.html") ||
    message.type !== "save"
  )
    return;
  capture(message).then(respond);
  return true;
});
