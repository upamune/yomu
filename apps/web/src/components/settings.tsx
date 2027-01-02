import { useLocalStorage } from "@mantine/hooks";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  CircleCheck,
  LogOut,
  RefreshCw,
  Save,
  Trash,
} from "lucide-react";
import { useState } from "react";

import { Select } from "@/components/ui/select";

import { logout, request, sync } from "../lib/session";
import { useReader } from "../lib/view";
import { Blank, Sheet, useAction } from "./common";
import { DeviceCode } from "./device-code";
import { Archive } from "./subscriptions";
import { Action, IconButton } from "./ui/controls";

export function Settings() {
  const { library, open, notify, navigate } = useReader();
  const { busy, run, notice } = useAction();
  const [days, setDays] = useState(library.settings.days);
  const [enabled, setEnabled] = useState(library.settings.enabled);
  const [font, changeFont] = useLocalStorage({
    key: "reader-font",
    defaultValue: "normal",
  });
  const [theme, changeTheme] = useLocalStorage({
    key: "theme",
    defaultValue: "auto",
  });
  return (
    <Sheet title="設定">
      <div className="columns">
        <label>
          表示
          <Select
            value={theme}
            onChange={(event) => changeTheme(event.target.value)}
          >
            <option value="auto">システム</option>
            <option value="light">ライト</option>
            <option value="dark">ダーク</option>
          </Select>
        </label>
        <label>
          本文サイズ
          <Select
            value={font}
            onChange={(event) => changeFont(event.target.value)}
          >
            <option value="small">小</option>
            <option value="normal">標準</option>
            <option value="large">大</option>
            <option value="largest">特大</option>
          </Select>
        </label>
      </div>
      <button
        className="row"
        type="button"
        onClick={() => open({ kind: "aiSettings" })}
      >
        AI の設定
        <ChevronRight className="chevron" aria-hidden="true" />
      </button>
      <details className="settings-group">
        <summary className="row">
          関心の学習
          <ChevronRight className="chevron" aria-hidden="true" />
        </summary>
        <div className="settings-group-body">
          <label className="check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            自動でスターや強調を付ける
          </label>
          <label>
            過去の評価の影響が半分になるまで
            <Select
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              {[7, 21, 60].map((value) => (
                <option key={value} value={value}>
                  {value} 日
                </option>
              ))}
            </Select>
          </label>
          <div className="actions spread">
            <Action onClick={() => open({ kind: "evaluation" })}>
              <CircleCheck />
              判定を検証
            </Action>
            <Action
              primary
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await request("settings", { days, enabled }, "PUT");
                  await sync();
                  notify("学習設定を保存しました");
                  open();
                })
              }
            >
              <Save />
              学習設定を保存
            </Action>
          </div>
          <div className="actions">
            <Action
              variant="destructive"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!confirm("すべての記事の関心履歴を削除しますか？")) {
                    return;
                  }
                  await request("history/clear", {});
                  await sync();
                  open();
                  notify("履歴を削除しました");
                })
              }
            >
              <Trash />
              関心履歴を削除
            </Action>
          </div>
        </div>
      </details>
      <details className="settings-group">
        <summary className="row">
          購読と記事の管理
          <ChevronRight className="chevron" aria-hidden="true" />
        </summary>
        <div className="settings-group-body">
          <button
            type="button"
            className="row"
            onClick={() => navigate({ view: "muted" })}
          >
            ミュートした記事
            <ChevronRight className="chevron" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="row"
            onClick={() => open({ kind: "add" })}
          >
            購読を追加・OPML 読み込み
            <ChevronRight className="chevron" aria-hidden="true" />
          </button>
          <Archive />
        </div>
      </details>
      <button
        type="button"
        className="row"
        onClick={() => open({ kind: "delivery" })}
      >
        ブリーフィングと外部配信
        <ChevronRight className="chevron" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="row"
        onClick={() => open({ kind: "devices" })}
      >
        端末の管理
        <ChevronRight className="chevron" aria-hidden="true" />
      </button>
      <details className="settings-group">
        <summary className="row">
          同期とログアウト
          <ChevronRight className="chevron" aria-hidden="true" />
        </summary>
        <div className="settings-group-body">
          <div className="actions spread">
            <Action
              onClick={() =>
                run(async () => {
                  await sync();
                  open();
                })
              }
            >
              <RefreshCw />
              今すぐ同期
            </Action>

            <Action
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (
                    confirm(
                      "未送信の変更とキャッシュをこのブラウザーから消去し、ログアウトしますか？"
                    )
                  ) {
                    await logout();
                  }
                })
              }
            >
              <LogOut />
              ログアウト
            </Action>
          </div>
        </div>
      </details>
      {notice}
    </Sheet>
  );
}
interface DevicesResult {
  devices: { id: string; name: string }[];
}
export function Devices() {
  const { deviceId } = useReader();
  const { busy, run, notice } = useAction();
  const list = useQuery({
    queryKey: ["devices"],
    queryFn: () => request<DevicesResult>("devices"),
  });
  return (
    <Sheet title="端末の管理">
      <DeviceCode />
      <h3>登録済みの端末</h3>
      {list.isError && <p role="alert">端末を取得できません。</p>}
      {list.data?.devices.map((row) => (
        <div className="row" key={row.id}>
          <span>{row.name}</span>
          {deviceId === row.id ? (
            <small>
              <CircleCheck /> この端末
            </small>
          ) : (
            <IconButton
              label={`${row.name} の登録を解除`}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!confirm(`${row.name} のアクセス権を失効させますか？`)) {
                    return;
                  }
                  await request("revoke", { id: row.id });
                  await list.refetch();
                })
              }
            >
              <Trash />
            </IconButton>
          )}
        </div>
      ))}
      {notice}
    </Sheet>
  );
}
interface Sample {
  id: string;
  title: string;
  source: string;
}
interface Weekly {
  week: string;
  count: number;
  precision: number;
  miss: number;
  lift: number;
}
const percentage = new Intl.NumberFormat("ja-JP", {
  style: "percent",
  maximumFractionDigits: 1,
});
export function Evaluation() {
  const [sample, setSample] = useState<Sample>();
  const { run, notice, busy } = useAction();
  const metrics = useQuery({
    queryKey: ["metrics"],
    queryFn: () => request<{ weeks: Weekly[] }>("metrics"),
  });
  const rate = (wanted: boolean) =>
    run(async () => {
      await request("rate", { id: sample?.id, wanted });
      setSample(undefined);
      await metrics.refetch();
    });
  return (
    <Sheet title="判定を検証">
      <p>無作為に選んだ記事を、予測が見えない状態で評価します。</p>
      {sample ? (
        <>
          <h3>{sample.title}</h3>
          <small>{sample.source}</small>
          <div className="actions">
            <Action disabled={busy} onClick={() => rate(false)}>
              今は違う
            </Action>
            <Action primary disabled={busy} onClick={() => rate(true)}>
              読みたい
            </Action>
          </div>
        </>
      ) : (
        <Action
          disabled={busy}
          onClick={() =>
            run(async () => setSample(await request<Sample>("sample")))
          }
        >
          評価する記事を選ぶ
        </Action>
      )}
      {notice}
      {metrics.isError && <p role="alert">集計結果を取得できません。</p>}
      {metrics.data?.weeks.map((row) => (
        <div key={row.week} className="row stacked">
          <strong>
            {row.week} · {row.count} 件
          </strong>
          <small>
            スター的中率 {percentage.format(row.precision)} · 見逃し率{" "}
            {percentage.format(row.miss)} · 新着順との差{" "}
            {percentage.format(row.lift)}
          </small>
        </div>
      ))}
      {!metrics.data?.weeks.length && !sample && (
        <Blank title="評価すると週ごとの結果が表示されます" />
      )}
    </Sheet>
  );
}
