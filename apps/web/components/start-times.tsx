"use client";

import { useState } from "react";
import { Alert, Button, Skeleton, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { problemInfo } from "@/lib/api/browser";
import type { Availability } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";

type Start = Availability["starts"][number];

const SLOT_MS = 30 * 60_000;

// every half hour the Branch is open, greyed out unless the server offered it
function timeGrid({ hours, starts }: Pick<Availability, "starts" | "hours">) {
  const offered = new Map(starts.map((s) => [Date.parse(s.start), s]));
  const times = new Set(offered.keys());
  if (hours) {
    const close = Date.parse(hours.closesAt);
    for (let at = Math.ceil(Date.parse(hours.opensAt) / SLOT_MS) * SLOT_MS; at < close; at += SLOT_MS) times.add(at);
  }
  return [...times].sort((a, b) => a - b).map((at) => ({ at, offered: offered.get(at) }));
}

export function TimeGrid({
  label,
  availability,
  value,
  onChange,
}: {
  label: string;
  availability: Pick<Availability, "starts" | "hours">;
  value: string | null;
  onChange: (start: string) => void;
}) {
  const locale = useLocale();
  const grid = timeGrid(availability);
  const selected = grid.find((g) => g.offered && value && Date.parse(value) === g.at);
  return (
    <ToggleButtonGroup
      aria-label={label}
      selectionMode="single"
      isDetached
      fullWidth
      className="grid grid-cols-4 gap-2"
      selectedKeys={selected ? [String(selected.at)] : []}
      onSelectionChange={(keys) => {
        const [picked] = keys;
        const slot = grid.find((g) => String(g.at) === picked);
        if (slot?.offered) onChange(slot.offered.start);
      }}
    >
      {grid.map((g) => (
        <ToggleButton
          key={g.at}
          id={String(g.at)}
          isDisabled={!g.offered}
          className="min-w-0 tabular-nums data-[disabled=true]:line-through"
        >
          {formatMyt(new Date(g.at).toISOString(), locale, "time")}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

export function TimesSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="grid grid-cols-4 gap-2">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-9 rounded-[var(--radius)]" />
      ))}
    </div>
  );
}

const TAKEN = ["just-taken", "start-not-offered"];

// the picked start, only while the server still offers it; a refusal that it's gone drops it and asks again
export function useStartChoice(starts: Start[] | undefined, startsKey: QueryKey) {
  const queryClient = useQueryClient();
  const [start, setStart] = useState<string | null>(null);
  const chosen = starts?.find((s) => start && Date.parse(s.start) === Date.parse(start));
  const onRefused = (error: unknown) => {
    if (!TAKEN.includes(problemInfo(error).slug)) return;
    setStart(null);
    void queryClient.invalidateQueries({ queryKey: startsKey });
  };
  return { start, setStart, chosen, onRefused };
}

// the time went to someone else first; the server's next free starts are offered instead
export function JustTaken({
  title,
  nextLabel,
  starts,
  onPick,
}: {
  title: string;
  nextLabel: string;
  starts: string[];
  onPick: (start: string) => void;
}) {
  const locale = useLocale();
  return (
    <Alert status="warning" role="alert">
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{title}</Alert.Title>
        {starts.length > 0 && (
          <>
            <Alert.Description>{nextLabel}</Alert.Description>
            <div className="flex flex-wrap gap-2">
              {starts.map((iso) => (
                <Button key={iso} variant="secondary" size="sm" onPress={() => onPick(iso)}>
                  {formatMyt(iso, locale)}
                </Button>
              ))}
            </div>
          </>
        )}
      </Alert.Content>
    </Alert>
  );
}
