import type { ReactNode } from "react";

export const homeColumn = "mx-auto w-full max-w-6xl px-4 md:px-6";

export function HomeSection({
  id,
  name,
  title,
  lead,
  children,
}: {
  id?: string;
  name: string;
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-label={name} className={`${homeColumn} pt-20 md:pt-28`}>
      <div className="mb-8 flex max-w-2xl flex-col gap-3 md:mb-12">
        <h2 className="wg-display wg-slant text-[1.65rem] leading-[1.1] text-balance md:text-[2.6rem]">{title}</h2>
        {lead}
      </div>
      {children}
    </section>
  );
}
