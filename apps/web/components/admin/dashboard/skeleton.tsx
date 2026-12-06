import { Skeleton } from "@heroui/react";

const bar = "rounded-[var(--radius)]";

// the dashboard's own shape: a header, three Branch cards, then the wide blocks
export function DashboardSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Skeleton className={`h-5 w-40 ${bar}`} />
        <Skeleton className={`h-9 w-full sm:w-72 ${bar}`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className={`h-28 ${bar}`} />
        ))}
      </div>
      <Skeleton className={`h-56 ${bar}`} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Skeleton className={`h-40 ${bar}`} />
        <Skeleton className={`h-40 ${bar}`} />
      </div>
    </div>
  );
}
