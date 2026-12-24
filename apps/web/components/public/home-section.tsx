import type { ReactNode } from "react";

export const homeColumn = "mx-auto w-full max-w-6xl px-4 md:px-6";

// a section of the home page: a landmark by its plain name, under a big heading set to the right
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
    <section id={id} aria-label={name} className={`${homeColumn} scroll-mt-4 py-12 md:py-16`}>
      <div className="mb-10 ml-auto flex max-w-2xl flex-col items-end gap-4 text-right md:mb-14">
        <h2 className="wg-display text-[1.65rem] leading-[1.1] font-semibold text-balance text-white/50 md:text-[2.6rem]">
          {title}
        </h2>
        {lead}
      </div>
      {children}
    </section>
  );
}
