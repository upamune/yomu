import { ArrowRight, CloudOff, RefreshCw, ScanQrCode, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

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
      {!scanning && <div className="pair-divider">または</div>}
    </>
  );
}

type PairStep = "name" | "code" | "scan";

export function PairForm({
  busy,
  error,
  clearError,
  submit,
}: {
  busy: boolean;
  error: string;
  clearError: () => void;
  submit: (code: string, name: string) => void;
}) {
  const [step, setStep] = useState<PairStep>(() =>
    busy || error ? "code" : "name"
  );
  const [name, setName] = useState("Web");
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState("");
  const codeInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    if (!moveFocus.current) {
      return;
    }
    moveFocus.current = false;
    if (step === "code") {
      codeInput.current?.focus();
    }
    if (step === "name") {
      nameInput.current?.focus();
    }
  }, [step]);

  const trimmedName = name.trim();
  const stepNumber = step === "name" ? 1 : 2;
  const scanning = step === "scan";
  const disabled =
    busy || scanning || !completeCode(compactCode(value)) || Boolean(problem);
  const feedback = problem || error;
  const finish = useCallback((code?: string, message = "") => {
    setStep("code");
    setProblem(message);
    if (code) {
      setValue(formattedCode(code));
    }
  }, []);
  const toggleScan = () => {
    setProblem("");
    if (scanning) {
      setStep("code");
      return;
    }
    clearError();
    moveFocus.current = false;
    setStep("scan");
  };
  const changeName = () => {
    setProblem("");
    clearError();
    moveFocus.current = true;
    setStep("name");
  };
  return (
    <main className="start">
      <form
        className="pair"
        onSubmit={(event) => {
          event.preventDefault();
          if (step === "name") {
            if (trimmedName) {
              clearError();
              moveFocus.current = true;
              setStep("code");
            }
            return;
          }
          if (step === "code" && !disabled) {
            submit(compactCode(value), trimmedName);
          }
        }}
      >
        <div className="pair-head">
          <Brand />
          <span className="pair-step" aria-label={`ステップ ${stepNumber} / 2`}>
            {stepNumber} / 2
          </span>
        </div>
        <h1>このブラウザーを登録</h1>
        {step === "name" ? (
          <>
            <p>ほかの端末と区別できる名前を付けてください。</p>
            <label>
              端末名
              <input
                ref={nameInput}
                name="name"
                autoComplete="off"
                value={name}
                required
                maxLength={120}
                onChange={(event) => {
                  setName(event.currentTarget.value.slice(0, 120));
                }}
              />
            </label>
            <Action primary disabled={!trimmedName} type="submit">
              <span className="pair-label">
                <span>次へ</span>
              </span>
              <ArrowRight />
            </Action>
          </>
        ) : (
          <>
            <p>ほかの端末で「端末の管理」を開き、コードを発行してください。</p>
            <div className="pair-device">
              <span className="pair-device-name" title={trimmedName}>
                {trimmedName}
              </span>
              <Action
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label="端末名を変更"
                onClick={changeName}
              >
                変更
              </Action>
            </div>
            <ScanControl
              scanning={scanning}
              busy={busy}
              finish={finish}
              toggle={toggleScan}
            />
            {!scanning && (
              <>
                <label>
                  ワンタイムコード
                  <input
                    ref={codeInput}
                    name="code"
                    value={value}
                    placeholder="0000 0000 0000 0000"
                    autoComplete="one-time-code"
                    required
                    autoCapitalize="characters"
                    spellCheck={false}
                    readOnly={busy}
                    onChange={(event) => {
                      clearError();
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
                    }}
                    onPaste={(event) => {
                      const pasted = compactCode(
                        event.clipboardData.getData("text")
                      );
                      if (completeCode(pasted)) {
                        event.preventDefault();
                        clearError();
                        finish(pasted);
                      }
                    }}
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
              </>
            )}
          </>
        )}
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
