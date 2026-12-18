import Link from "next/link";
import type { ReactNode } from "react";

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline-offset-4 hover:underline"
    >
      <span aria-hidden="true">←&nbsp;</span>
      {children}
    </Link>
  );
}
