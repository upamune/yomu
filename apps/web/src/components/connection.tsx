import { ArrowRight, CloudOff, RefreshCw } from "lucide-react";

import { Brand } from "./ui/brand";
import { Action, IconButton } from "./ui/controls";

export function PairForm({
  busy,
  error,
  submit,
}: {
  busy: boolean;
  error: string;
  submit: (code: string, name: string) => void;
}) {
  return (
    <main className="start">
      <form
        className="pair"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          submit(
            String(data.get("code")).replaceAll(" ", ""),
            String(data.get("name"))
          );
        }}
      >
        <Brand />
        <h1>このブラウザーを登録</h1>
        <p>
          ほかの端末で「登録端末」を開き、コードを発行してください。初回はサーバーで発行できます。
        </p>
        <label>
          端末名
          <input
            name="name"
            autoComplete="off"
            defaultValue="Web"
            required
            maxLength={120}
          />
        </label>
        <label>
          使い切りコード
          <input
            name="code"
            placeholder="例　74A1 C210 9E3B 5F60"
            autoComplete="one-time-code"
            required
            maxLength={128}
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>
        <div role="alert" className="pair-error">
          {error}
        </div>
        <Action primary disabled={busy} type="submit">
          <span className="pair-label">
            <span aria-hidden={busy}>ライブラリを開く</span>
            {busy && <span>登録中…</span>}
          </span>
          <ArrowRight />
        </Action>
      </form>
    </main>
  );
}

export function Connection({
  error,
  offline,
  retry,
}: {
  error: string;
  offline: boolean;
  retry: () => void;
}) {
  return (
    <main className="start">
      <div className="waiting">
        <Brand />
        {error || offline ? (
          <>
            <p>{error || "オフラインです。"}</p>
            <Action onClick={retry}>再接続</Action>
          </>
        ) : (
          <p>同期しています…</p>
        )}
      </div>
    </main>
  );
}

export function SyncNotice({
  pending,
  error,
  offline,
  conflicts,
  resolve,
  retry,
}: {
  pending: number;
  error: string;
  offline: boolean;
  conflicts: number;
  resolve: () => void;
  retry: () => void;
}) {
  return (
    <>
      {offline && <CloudOff />}
      {error || (offline ? "オフライン" : "")}
      {pending > 0 && <span>未同期 {pending} 件</span>}
      {conflicts > 0 && (
        <button type="button" onClick={resolve}>
          競合を確認（{conflicts}）
        </button>
      )}
      <IconButton label="同期" onClick={retry}>
        <RefreshCw />
      </IconButton>
    </>
  );
}
