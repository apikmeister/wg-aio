"use client";

import { useState } from "react";
import type { Ref } from "react";
import { Input, Label, TextField } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { useBoardActions } from "@/components/board/actions";
import { findPlate } from "@/lib/board";
import type { Board } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

type Props = { board: Board; inputRef: Ref<HTMLInputElement>; onOpen: (id: string) => void };

// finds a car in the day shown; Enter opens the first
export function FindPlate({ board, inputRef, onOpen }: Props) {
  const t = useTranslations("board.find");
  const tBoard = useTranslations("board");
  const locale = useLocale();
  const vehicle = useVehicleLabel();
  const canAct = !!useBoardActions();
  const [typed, setTyped] = useState("");
  const found = findPlate(board, typed);
  const asked = typed.replace(/\s/g, "").length >= 2;
  const open = (id: string) => {
    setTyped("");
    onOpen(id);
  };
  return (
    <form
      role="search"
      className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (found[0]) open(found[0].item.id);
      }}
    >
      <TextField value={typed} onChange={setTyped} className="flex flex-col gap-1">
        <Label className="sr-only">{t("label")}</Label>
        <Input
          ref={inputRef}
          type="search"
          placeholder={t("label")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </TextField>
      {asked && found.length === 0 && (
        <p role="status" className="text-sm text-muted">
          {t("none")}{" "}
          {canAct && (
            <a
              href={`/check-in?plate=${encodeURIComponent(typed.trim())}`}
              className="font-semibold text-foreground underline underline-offset-4"
            >
              {t("checkIn")}
            </a>
          )}
        </p>
      )}
      {found.length > 0 && (
        <ul aria-label={t("found")} className="flex flex-col gap-1">
          {found.slice(0, 5).map(({ bay, item }) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => open(item.id)}
                className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 rounded-md border border-border bg-surface px-3 py-1.5 text-left text-sm hover:border-foreground"
              >
                <span className="font-semibold">{vehicle(item.vehicle)}</span>
                <span className="text-muted tabular-nums">
                  {bay.code} · {formatMyt(item.start, locale, "time")} · {tBoard(`status.${item.status}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
