import { Chip } from "@heroui/react";

// a Job's step on a card; yellow while the work is in progress
export function StepChip({ step, label }: { step: string; label: string }) {
  return (
    <Chip size="sm" color={step === "in_progress" ? "accent" : "default"} variant="soft">
      {label}
    </Chip>
  );
}
