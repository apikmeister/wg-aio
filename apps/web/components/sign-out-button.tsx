"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/browser";
import { AUTH_ROUTES } from "@/lib/site";
import type { SignedInSite } from "@/lib/site";

// once the session is gone, drop what it loaded and go back to sign-in
export function useSignedOut() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return () => {
    queryClient.clear();
    router.replace("/sign-in");
    router.refresh();
  };
}

export function SignOutButton({
  site,
  variant = "ghost",
}: {
  site: SignedInSite;
  // outline where it stands on its own, not in a menu
  variant?: "ghost" | "outline";
}) {
  const t = useTranslations("nav");
  const signedOut = useSignedOut();
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    // a 401 means the session had already ended, which is the goal anyway
    await api.POST(AUTH_ROUTES[site].signOut).catch(() => undefined);
    signedOut();
  };

  return (
    <Button
      variant={variant}
      size={variant === "ghost" ? "sm" : "md"}
      className={`w-full ${variant === "ghost" ? "justify-start" : ""}`}
      isPending={busy}
      onPress={signOut}
    >
      {t("signOut")}
    </Button>
  );
}
