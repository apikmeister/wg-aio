import { useLayoutEffect, useRef, useState } from "react";
import { SIZE_CLASSES } from "@wg/contract/client";
import type { SizeClass } from "@/lib/handoff";
import { FIXES, INSIDE, LADDER, NO_CHOICE, POLISHES, extraOffered, stepOffered } from "@/lib/public-site";
import type { CatalogueService, Choice, Extra } from "@/lib/public-site";

type Picks = { size: SizeClass | null; choice: Choice };

// prices show for Medium until the visitor picks a size
export const shownSize = (picked: SizeClass | null): SizeClass => picked ?? "M";

// per tab, so opening a car and coming back finds the estimate as it was
const KEPT = "wg.estimate";

function keep({ size, choice }: Picks) {
  try {
    if (size || choice.step || choice.extras.length > 0) {
      sessionStorage.setItem(KEPT, JSON.stringify({ size, ...choice }));
    } else {
      sessionStorage.removeItem(KEPT);
    }
  } catch {
    // storage turned off: the picks last as long as the page
  }
}

function readKept(): Record<string, unknown> {
  try {
    return Object(JSON.parse(sessionStorage.getItem(KEPT) ?? "{}"));
  } catch {
    return {};
  }
}

// anyone can edit what's stored, and the prices may have changed since
function keptPicks(services: CatalogueService[]): Picks {
  const kept = readKept();
  const size = SIZE_CLASSES.find((s) => s === kept.size) ?? null;
  const shown = shownSize(size);
  const step = LADDER.find((s) => s.id === kept.step && stepOffered(services, s, shown))?.id ?? null;
  const levels = Object(kept.polish) as Record<string, unknown>;
  const polish = Object.fromEntries(
    LADDER.flatMap(({ id }) => POLISHES.filter((p) => p === levels[id]).map((p) => [id, p])),
  );
  const extras = [...new Set(Array.isArray(kept.extras) ? kept.extras : [])].filter(
    (code): code is Extra => [...INSIDE, ...FIXES].includes(code) && extraOffered(services, code, shown),
  );
  return { size, choice: { step, polish, extras } };
}

// the size and tiles picked, kept for the tab; the kept ones come back once there are prices to check them against
export function useEstimatePicks(services: CatalogueService[] | undefined) {
  const [picks, setPicks] = useState<Picks>({ size: null, choice: NO_CHOICE });
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!services || restored.current) return;
    restored.current = true;
    setPicks(keptPicks(services));
  }, [services]);
  const change = (next: Picks) => {
    setPicks(next);
    keep(next);
  };
  return {
    ...picks,
    pickSize: (size: SizeClass) => change({ ...picks, size }),
    setChoice: (choice: Choice) => change({ ...picks, choice }),
  };
}
