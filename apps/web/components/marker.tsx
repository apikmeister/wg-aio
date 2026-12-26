import type { ReactNode } from "react";

// a gold marker behind the word in light, gold text in dark, so it stays readable in both
export const marker = {
  mark: (chunks: ReactNode) => (
    <span className="rounded-md bg-accent box-decoration-clone px-1 text-accent-foreground dark:bg-transparent dark:px-0 dark:text-accent">
      {chunks}
    </span>
  ),
};
