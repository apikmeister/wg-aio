import type { ReactNode } from "react";

// a yellow marker behind the word in light, yellow text in dark, so it stays readable in both
export const marker = {
  mark: (chunks: ReactNode) => (
    <span className="rounded-md bg-accent px-1 text-accent-foreground dark:bg-transparent dark:px-0 dark:text-accent">
      {chunks}
    </span>
  ),
};
