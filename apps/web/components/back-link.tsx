import Link from "next/link";
import type { ReactNode } from "react";

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="self-start text-sm font-semibold underline-offset-4 hover:underline">
      <span aria-hidden="true">← </span>
      {children}
    </Link>
  );
}
