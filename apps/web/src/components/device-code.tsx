import { Check, Copy, QrCode, RefreshCw, Timer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";

import { formattedCode } from "../lib/pairing";
import { request } from "../lib/session";
import { useAction } from "./common";
import { Action } from "./ui/controls";

interface Issued {
  code: string;
  until: number;
}

function Ticket({ current }: { current: Issued }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.ceil((current.until - now) / 1000);
  if (left <= 0) {
    return <output>有効期限が切れました。もう一度発行してください。</output>;
  }
  return (
    <div className="code">
      <QRCodeSVG
        value={current.code}
        size={176}
        marginSize={4}
        title="登録用 QR コード"
      />
      <strong>{formattedCode(current.code)}</strong>
      <span className="code-clock">
        <Timer /> 残り {Math.floor(left / 60)}:
        {String(left % 60).padStart(2, "0")} · 1回のみ有効
      </span>
      <Action
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(current.code);
            setCopied(true);
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? "コピーしました" : "コードをコピー"}
      </Action>
      {failed && (
        <small role="alert">コードを選択してコピーしてください。</small>
      )}
    </div>
  );
}

export function DeviceCode() {
  const [current, setCurrent] = useState<Issued>();
  const { run, busy, notice } = useAction();
  return (
    <section className="pair-issue">
      <h3>新しい端末を追加</h3>
      <p>
        {current
          ? "新しい端末で QR コードを読み取るか、下の16文字を入力してください。"
          : "自分のスマートフォンやブラウザーで同じライブラリを開けます。コードは5分間、1回だけ使えます。"}
      </p>
      {current && <Ticket key={current.until} current={current} />}
      {notice}
      <Action
        primary={!current}
        variant={current ? "ghost" : "default"}
        disabled={busy}
        onClick={() =>
          run(async () => {
            const until = Date.now() + 300_000;
            const { code } = await request<{ code: string }>("code", {});
            setCurrent({ code, until });
          })
        }
      >
        {current ? <RefreshCw /> : <QrCode />}
        {current ? "再発行" : "ワンタイムコードを発行"}
      </Action>
      {current && <small>再発行すると、前のコードは使えなくなります。</small>}
    </section>
  );
}
