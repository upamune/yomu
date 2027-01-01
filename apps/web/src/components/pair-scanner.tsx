import { useEffect, useRef } from "react";

import { compactCode, completeCode } from "../lib/pairing";

function stop(stream?: MediaStream) {
  for (const track of stream?.getTracks() ?? []) {
    track.stop();
  }
}

function frame(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  const { videoWidth: width, videoHeight: height } = video;
  const side = Math.min(width, height);
  if (!side || video.readyState < 2) {
    return;
  }
  const size = Math.min(640, side);
  if (canvas.width !== size) {
    canvas.width = size;
    canvas.height = size;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx?.drawImage(
    video,
    (width - side) / 2,
    (height - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size
  );
  return ctx?.getImageData(0, 0, size, size);
}

export function PairScanner({
  finish,
}: {
  finish: (code?: string, error?: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const view = video.current;
    if (!view) {
      return;
    }
    let closed = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    const close = () => {
      closed = true;
      window.clearInterval(timer);
      stop(stream);
      view.srcObject = null;
    };
    const leave = () => {
      close();
      finish();
    };
    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
      if (closed) {
        stop(stream);
        return;
      }
      view.srcObject = stream;
      await view.play();
      const { default: decode } = await import("jsqr");
      if (closed) {
        return;
      }
      const canvas = document.createElement("canvas");
      timer = window.setInterval(() => {
        const image = frame(view, canvas);
        if (image) {
          const qr = decode(image.data, image.width, image.height, {
            inversionAttempts: "dontInvert",
          });
          if (qr) {
            const code = compactCode(qr.data);
            close();
            if (completeCode(code)) {
              finish(code);
            } else {
              finish(
                undefined,
                "yomu の登録用 QR コードを読み取ってください。"
              );
            }
          }
        }
      }, 180);
    };
    document.addEventListener("visibilitychange", leave);
    window.addEventListener("pagehide", leave);
    start().catch(() => {
      if (!closed) {
        close();
        finish(undefined, "カメラを使用できません。コードを入力してください。");
      }
    });
    return () => {
      document.removeEventListener("visibilitychange", leave);
      window.removeEventListener("pagehide", leave);
      close();
    };
  }, [finish]);
  return (
    <div className="scan-preview">
      <video
        ref={video}
        muted
        playsInline
        aria-label="登録用 QR コードを枠に合わせてください"
      />
    </div>
  );
}
