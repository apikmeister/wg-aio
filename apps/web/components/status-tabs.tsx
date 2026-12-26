"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { ToggleButton, ToggleButtonGroup } from "@heroui/react";

const ALL = "all";

type Props<T, S extends string> = {
  label: string;
  allLabel: string;
  statuses: readonly S[];
  labelOf: (status: S) => string;
  items: T[];
  statusOf: (item: T) => S;
  // leave out statuses nothing has, except the one picked
  hideEmpty?: boolean;
  // gets the picked status's items, or every item and null under All
  children: (shown: T[], picked: S | null) => ReactNode;
};

// All, then a tab for every status (or only those in use), each with its count
export function StatusTabs<T, S extends string>({
  label,
  allLabel,
  statuses,
  labelOf,
  items,
  statusOf,
  hideEmpty = false,
  children,
}: Props<T, S>) {
  const [picked, setPicked] = useState<S | null>(null);
  const count = (s: S) => items.filter((i) => statusOf(i) === s).length;
  const shown = picked === null ? items : items.filter((i) => statusOf(i) === picked);
  const tab = (id: string, text: string, n: number) => (
    <ToggleButton key={id} id={id}>
      {text} <span className="tabular-nums opacity-70">{n}</span>
    </ToggleButton>
  );

  return (
    <>
      <ToggleButtonGroup
        isDetached
        aria-label={label}
        selectionMode="single"
        disallowEmptySelection
        size="sm"
        className="flex-wrap justify-start gap-2"
        selectedKeys={[picked ?? ALL]}
        onSelectionChange={(keys) => {
          const [next] = keys;
          setPicked(statuses.find((s) => s === next) ?? null);
        }}
      >
        {tab(ALL, allLabel, items.length)}
        {statuses.filter((s) => !hideEmpty || s === picked || count(s) > 0).map((s) => tab(s, labelOf(s), count(s)))}
      </ToggleButtonGroup>
      {children(shown, picked)}
    </>
  );
}
