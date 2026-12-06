"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/browser";

export function SignOutButton({ site }: { site: "club" | "admin" }) {
  const t = useTranslations("nav");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    const path = site === "club" ? "/api/club/auth/sign-out" : "/api/admin/auth/sign-out";
    // a 401 means the session had already ended, which is the goal anyway
    await api.POST(path).catch(() => undefined);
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
