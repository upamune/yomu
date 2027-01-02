import { useState } from "react";

import { request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { useAction } from "./common";
import { Action } from "./ui/controls";

export function VampSettings() {
  const { library, notify, preview } = useReader();
  const connected = library.settings.vampBaseUrl ?? "";
  const [baseUrl, setBaseUrl] = useState(connected);
  const [apiKey, setApiKey] = useState("");
  const [confirm, setConfirm] = useState(false);
  const { busy, notice, run } = useAction();
  const connect = () =>
    run(async () => {
      const target = baseUrl.trim();
      try {
        await request("vamp", { baseUrl: target, apiKey }, "PUT");
        await sync();
        setBaseUrl(target);
        setConfirm(false);
        notify(connected ? "vamp の接続を更新しました" : "vamp に接続しました");
      } finally {
        setApiKey("");
      }
    });
  const disconnect = () =>
    run(async () => {
      await request("vamp", { disconnect: true }, "PUT");
      await sync();
      setBaseUrl("");
      setApiKey("");
      setConfirm(false);
      notify("vamp の接続を解除しました");
    });
  return (
    <div className="later-form">
      <label>
        vamp の推論 URL
        <input
          type="url"
          inputMode="url"
          value={baseUrl}
          placeholder="https://inference.example.com/v1"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={2048}
          onChange={(e) => setBaseUrl(e.target.value)}
        />
      </label>
      <label>
        {connected ? "新しい API キー" : "API キー"}
        <input
          type="password"
          value={apiKey}
          autoComplete="new-password"
          spellCheck={false}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </label>
      <p>
        API キーは Yomu ホストに暗号化して保存し、モデルの取得と推論に使います。
      </p>
      {preview && <p>デモでは外部に送信されません。</p>}
      <Action
        primary
        disabled={busy || !baseUrl.trim() || !apiKey}
        onClick={connect}
      >
        {connected ? "接続を更新" : "接続してモデルを取得"}
      </Action>
      {notice}
      <VampStatus />
      {connected && (
        <Action
          variant="destructive"
          disabled={busy}
          onClick={() => (confirm ? disconnect() : setConfirm(true))}
        >
          {confirm ? "解除を確定" : "接続を解除"}
        </Action>
      )}
    </div>
  );
}

function VampStatus() {
  const { library } = useReader();
  const { vampBaseUrl, models } = library.settings;
  if (!vampBaseUrl) {
    return null;
  }
  const count = models?.vamp?.length ?? 0;
  return (
    <p>
      {URL.parse(vampBaseUrl)?.host} に接続中
      <br />
      {count
        ? `利用できるモデルは ${count} 件です。`
        : "モデルが見つかりませんでした。"}
      「AI の設定」でプロファイルを作成し、使うモデルを選んでください。
    </p>
  );
}
