import { useId } from "react";
import type { ReactNode } from "react";
import { Chip } from "@heroui/react";
import { useTranslations } from "next-intl";
import type { OwnedVehicle } from "@/lib/club";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="wg-display text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

// cards that take their border colour from the caller: border-border, border-accent and so on
export const heroCard = "flex flex-col gap-3 rounded-[var(--radius)] border bg-surface p-5 text-surface-foreground";
export const panelCard = "flex flex-col gap-2 rounded-[var(--radius)] border bg-surface p-4";

export const dividedList =
  "flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface";

// a radio or checkbox drawn as a tappable card
export const choiceCard =
  "w-full rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent";

// the flow's main action, kept above the thumb while the form scrolls
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="wg-bottom-bar sticky z-10 -mx-4 flex flex-col gap-2 border-t border-separator bg-background/95 px-4 py-3 backdrop-blur">
      {children}
    </div>
  );
}

// plate, colour and Size Class, with any extra chips after the size
export function VehicleFacts({
  vehicle,
  children,
}: {
  vehicle: Pick<OwnedVehicle, "plate" | "colour" | "sizeClass">;
  children?: ReactNode;
}) {
  const t = useTranslations("club.garage");
  const tSizes = useTranslations("club.sizes");
  return (
    <>
      <p className="text-sm text-muted">
        {vehicle.plate && <span className="wg-display font-semibold text-foreground">{vehicle.plate}</span>}
        {vehicle.colour && <span> · {vehicle.colour}</span>}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Chip size="sm" variant="soft">
          {t("size", { size: tSizes(vehicle.sizeClass) })}
        </Chip>
        {children}
      </div>
    </>
  );
}

export function HeldNotice({ plate }: { plate: string | null }) {
  const t = useTranslations("club");
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-warning/40 bg-surface p-4">
      <Chip size="sm" variant="soft" color="warning">
        {t("garage.held")}
      </Chip>
      <p className="text-sm text-muted">{t("vehicle.heldBody", { plate: plate ?? t("garage.noPlate") })}</p>
    </div>
  );
}
