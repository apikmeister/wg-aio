"use client";

import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { useTranslations } from "next-intl";

type Status = "starting" | "on" | "blocked" | "none";

const SCAN_MS = 250;
// the same QR held up again is read again only after this long
const SAME_QR_MS = 4000;

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

// the browser's own reader where it has one, otherwise jsQR on a frame from the video
async function readFrame(video: HTMLVideoElement, detector: Detector | null, canvas: HTMLCanvasElement) {
  if (detector) {
    const [code] = await detector.detect(video);
    return code?.rawValue ?? null;
  }
  if (video.readyState < 2 || !video.videoWidth) return null;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(frame.data, frame.width, frame.height, { inversionAttempts: "dontInvert" })?.data ?? null;
}

export function QrScanner({ onScan, onNoCamera }: { onScan: (text: string) => void; onNoCamera?: () => void }) {
  const t = useTranslations("checkIn");
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const latest = useRef({ onScan, onNoCamera });
  useEffect(() => {
    latest.current = { onScan, onNoCamera };
  }, [onScan, onNoCamera]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    let last = { text: "", at: 0 };

    const without = (why: "blocked" | "none") => {
      if (stopped) return;
      setStatus(why);
      latest.current.onNoCamera?.();
    };

    async function start() {
      const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
      if (!media?.getUserMedia) return without("none");
      try {
        stream = await media.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      } catch (e) {
        const name = (e as { name?: string }).name;
        return without(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "none");
      }
      if (stopped || !video.current) return stream.getTracks().forEach((track) => track.stop());
      video.current.srcObject = stream;
      await video.current.play().catch(() => undefined);
      setStatus("on");

      const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
      const detector = Native ? new Native({ formats: ["qr_code"] }) : null;
      const canvas = document.createElement("canvas");
      let busy = false;
      timer = setInterval(async () => {
        if (busy || !video.current) return;
        busy = true;
        try {
          const text = await readFrame(video.current, detector, canvas);
          const now = Date.now();
          if (text && (text !== last.text || now - last.at > SAME_QR_MS)) {
            last = { text, at: now };
            latest.current.onScan(text);
          }
        } catch {
          // a frame that can't be read yet; try the next one
        } finally {
          busy = false;
        }
      }, SCAN_MS);
    }

    void start();
    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // without a camera the black frame only pushes the search down, so say it in a line
  if (status === "blocked" || status === "none") {
    return <p className="text-sm text-muted">{t(`cameraStatus.${status}`)}</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative aspect-video w-full overflow-hidden rounded-[var(--radius)] border border-border bg-black">
        <video
          ref={video}
          muted
          playsInline
          aria-label={t("camera")}
          className={`h-full w-full object-cover ${status === "on" ? "" : "invisible"}`}
        />
        {status !== "on" && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white">
            {t(`cameraStatus.${status}`)}
          </p>
        )}
      </div>
      {status === "on" && <p className="text-sm text-muted">{t("scanHint")}</p>}
    </div>
  );
}
