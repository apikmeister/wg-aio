export function Wordmark({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className="grid size-7 place-items-center rounded-md bg-accent text-[11px] font-black text-accent-foreground"
      >
        WG
      </span>
      <span className="wg-display text-base font-bold tracking-tight">{name}</span>
    </span>
  );
}
