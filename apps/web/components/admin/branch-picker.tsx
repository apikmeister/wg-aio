"use client";

import { useId } from "react";
import { ToggleButton, ToggleButtonGroup } from "@heroui/react";

export const ALL_BRANCHES = "all";

// one Branch at a time, with an "every Branch" choice first when there's one to offer
export function BranchPicker({
  label,
  value,
  onChange,
  branches,
  allLabel,
  marked = [],
  markLabel,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  branches: { id: string; name: string }[];
  allLabel?: string | undefined;
  // Branches flagged with a dot, e.g. ones with edits not saved yet
  marked?: string[];
  markLabel?: string | undefined;
}) {
  const id = useId();
  return (
    <div className="flex max-w-full min-w-0 flex-col gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      {/* one row that scrolls sideways, rather than one Branch left alone on a second line */}
      <ToggleButtonGroup
        isDetached
        aria-labelledby={id}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[value]}
        onSelectionChange={(keys) => {
          const [picked] = keys;
          if (picked !== undefined) onChange(String(picked));
        }}
        className="-mx-1 max-w-[calc(100%+0.5rem)] flex-nowrap justify-start gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]"
      >
        {allLabel && (
          <ToggleButton id={ALL_BRANCHES} className="shrink-0">
            {allLabel}
          </ToggleButton>
        )}
        {branches.map((b) => (
          <ToggleButton key={b.id} id={b.id} className="shrink-0">
            {b.name}
            {marked.includes(b.id) && (
              <>
                <span aria-hidden className="ms-1.5 inline-block size-2 rounded-full bg-accent" />
                <span className="sr-only">{markLabel}</span>
              </>
            )}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </div>
  );
}
