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
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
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
        className="flex-wrap justify-start gap-2"
      >
        {allLabel && <ToggleButton id={ALL_BRANCHES}>{allLabel}</ToggleButton>}
        {branches.map((b) => (
          <ToggleButton key={b.id} id={b.id}>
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
