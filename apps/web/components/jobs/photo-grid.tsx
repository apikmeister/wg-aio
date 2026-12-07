"use client";

import { useSteadyLinks } from "@/lib/jobs";
import type { JobPhoto } from "@/lib/jobs";

export function PhotoGrid({ photos, alt }: { photos: JobPhoto[]; alt: (n: number) => string }) {
  const steady = useSteadyLinks(photos);
  return (
    <div className="@container">
      <ul className="grid grid-cols-3 gap-2 @xl:grid-cols-6">
        {steady.map((p, i) => (
          <li key={p.id}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a presigned link straight from the bucket */}
            <img
              src={p.url}
              alt={alt(i + 1)}
              className="aspect-square w-full rounded-[calc(var(--radius)-0.25rem)] border border-border object-cover"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
