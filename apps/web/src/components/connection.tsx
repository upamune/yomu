import { ArrowRight, CloudOff, RefreshCw, ScanQrCode, X } from "lucide-react";
import { useCallback, useState } from "react";

import {
  compactCode,
  completeCode,
  editCode,
  formattedCode,
} from "../lib/pairing";
import { PairScanner } from "./pair-scanner";
import { Brand } from "./ui/brand";
import { Action, IconButton } from "./ui/controls";

function ScanControl({
  scanning,
  busy,
  toggle,
  finish,
}: {
  scanning: boolean;
  busy: boolean;
  toggle: () => void;
  finish: (value?: string, error?: string) => void;
}) {
  return (
    <>
      {" "}
      <Action
        variant="outline"
        disabled={busy}
        aria-expanded={scanning}
        onClick={toggle}
      >
        {scanning ? <X /> : <ScanQrCode />}
        {scanning ? "カメラを閉じる" : "QR コードを読み取る"}
      </Action>
      {scanning && <PairScanner finish={finish} />}
      <div className="pair-divider">
        {scanning ? "QR コードを枠に合わせる" : "または手入力"}
      </div>
    </>
  );
}

export function PairForm({
  busy,
  error,
  submit,
}: {
  busy: boolean;
  error: string;
  submit: (code: string, name: string) => void;
}) {
  const [value, setValue] = useState("");
  const [scanning, setScanning] = useState(false);
  const [problem, setProblem] = useState("");
  const finish = useCallback((code?: string, message = "") => {
    setScanning(false);
    setProblem(message);
    if (code) {
      setValue(formattedCode(code));
    }
  }, []);
  const disabled =
    busy || scanning || !completeCode(compactCode(value)) || Boolean(problem);
  const feedback = problem || error;
  return (
    <main className="start">
      <form
        className="pair"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) {
            const data = new FormData(event.currentTarget);
            submit(compactCode(value), String(data.get("name")));
          }
        }}
      >
        <Brand />
        <h1>このブラウザーを登録</h1>
        <p>ほかの端末で「端末の管理」を開き、コードを発行してください。</p>
        <ScanControl
          scanning={scanning}
          busy={busy}
          finish={finish}
          toggle={() => {
            setProblem("");
            setScanning(!scanning);
          }}
        />
        <label>
          ワンタイムコード
          <input
            name="code"
            value={value}
            placeholder="0000 0000 0000 0000"
            autoComplete="one-time-code"
            required
            autoCapitalize="characters"
            spellCheck={false}
            readOnly={busy}
            onChange={(event) => {
              const next = editCode(
                event.currentTarget,
                value,
                event.nativeEvent
              );
              setProblem(
                next === undefined
                  ? "数字と A〜F の16文字を入力してください。"
                  : ""
              );
              setValue(next ?? value);
              setScanning(false);
            }}
            onPaste={(event) => {
              const pasted = compactCode(event.clipboardData.getData("text"));
              if (completeCode(pasted)) {
                event.preventDefault();
                finish(pasted);
              }
            }}
          />
        </label>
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
        <Action primary disabled={disabled} type="submit">
          <span className="pair-label">
            <span aria-hidden={busy}>ライブラリを開く</span>
            {busy && <span>登録中…</span>}
          </span>
          <ArrowRight />
        </Action>
        <div className="pair-feedback">
          <div role="alert" className="pair-error">
            {feedback}
          </div>
          {!feedback && (
            <small>初回はサーバーで発行したコードを使います。</small>
          )}
        </div>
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
