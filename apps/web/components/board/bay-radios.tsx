"use client";

import { Description, Label, Radio, RadioGroup } from "@heroui/react";
import { useTranslations } from "next-intl";
import type { BoardBay } from "@/lib/board";

type Props = {
  bays: BoardBay[];
  label: string;
  value: string | null;
  onChange: (bayId: string) => void;
  hint?: string;
  // a Bay that can't be picked, and why
  refuse?: (bay: BoardBay) => string | null;
  className?: string;
};

export function BayRadios({ bays, label, value, onChange, hint, refuse, className = "" }: Props) {
  const t = useTranslations("board");
  return (
    <RadioGroup value={value} onChange={onChange} className={`flex flex-col gap-2 ${className}`}>
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0">
        {bays
          .filter((b) => b.active)
          .map((b) => ({ ...b, why: refuse?.(b) ?? null }))
          .map((b) => (
            <Radio key={b.id} value={b.id} isDisabled={b.why !== null}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label>
                  {t("bayName", { code: b.code, type: t(`bayType.${b.type}`) })}
                  {b.why && ` · ${b.why}`}
                </Label>
              </Radio.Content>
            </Radio>
          ))}
      </div>
      {hint && <Description>{hint}</Description>}
    </RadioGroup>
  );
}
