"use client";

import { useState, useSyncExternalStore } from "react";
import { Alert, CloseButton } from "@heroui/react";
import { useTranslations } from "next-intl";

const DISMISSED_KEY = "wg_install_hint_dismissed";

function readDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function isIosSafariInBrowser() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  const installed =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia("(display-mode: standalone)").matches;
  return ios && safari && !installed;
}

const noSubscription = () => () => {};

export function InstallHint({ app }: { app: string }) {
  const t = useTranslations("installHint");
  const offered = useSyncExternalStore(
    noSubscription,
    () => isIosSafariInBrowser() && !readDismissed(),
    () => false,
  );
  const [dismissed, setDismissed] = useState(false);
  if (!offered || dismissed) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
    setDismissed(true);
  };

  return (
    <div className="px-4 pt-3">
      <Alert className="mx-auto max-w-md">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title>{t("title", { app })}</Alert.Title>
          <Alert.Description>{t("body")}</Alert.Description>
        </Alert.Content>
        <CloseButton aria-label={t("dismiss")} onPress={dismiss} />
      </Alert>
    </div>
  );
}
