"use client";

import type { ReactNode } from "react";
import { useSelectedLayoutSegments } from "next/navigation";

// the Admin Portal draws its own footer beside the sidebar
export function OutsideAdminShell({ children }: { children: ReactNode }) {
  return useSelectedLayoutSegments().includes("(shell)") ? null : children;
}
