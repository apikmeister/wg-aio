"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/browser";
import { AUTH_ROUTES } from "@/lib/site";
import type { SignedInSite } from "@/lib/site";

export function SignOutButton({ site }: { site: SignedInSite }) {
  const t = useTranslations("nav");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    // a 401 means the session had already ended, which is the goal anyway
    await api.POST(AUTH_ROUTES[site].signOut).catch(() => undefined);
    queryClient.clear();
    router.replace("/sign-in");
    router.refresh();
  };

  return (
    <Button variant="ghost" size="sm" className="w-full justify-start" isPending={busy} onPress={signOut}>
      {t("signOut")}
    </Button>
  );
}
