// the current dot in yellow, the ones before it filled, each step named under its dot
export function Stepper({
  label,
  steps,
  current,
  stepOf,
}: {
  label: string;
  steps: string[];
  current: number;
  stepOf: string | null;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ol
        aria-label={label}
        className="grid"
        style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
      >
        {steps.map((name, i) => (
          <li
            key={name}
            aria-current={i === current ? "step" : undefined}
            className="relative flex flex-col items-center gap-1.5 px-0.5 text-center"
          >
            {/* the line in from the step before */}
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute top-1.5 right-1/2 h-0.5 w-full ${i <= current ? "bg-foreground/70" : "bg-border"}`}
              />
            )}
            <span
              aria-hidden
              className={`relative z-10 size-3.5 shrink-0 rounded-full ${i === current ? "bg-accent ring-4 ring-accent/30" : i < current ? "bg-foreground/70" : "border-2 border-border bg-surface"}`}
            />
            <span
              className={`text-xs leading-tight break-words ${i === current ? "font-semibold text-foreground" : "text-muted"}`}
            >
              {name}
            </span>
          </li>
        ))}
      </ol>
      {stepOf && <p className="text-sm text-muted">{stepOf}</p>}
    </div>
  );
}
