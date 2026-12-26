// each company keeps its own mark: WG Detailing for detailing and WG Club, the Wheelersgate badge for cars
export type Mark = "detailing" | "wheelersgate";

const MARKS: Record<Mark, { src: string; width: number }> = {
  detailing: { src: "/assets/brand/wg-detailing-mark-160.png", width: 32 },
  wheelersgate: { src: "/assets/brand/wheelersgate-badge-160.png", width: 33 },
};

// a mark by itself, next to words that already say whose it is
export function CompanyMark({ mark }: { mark: Mark }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={MARKS[mark].src}
      alt=""
      width={44}
      height={44}
      className="size-11 shrink-0 rounded-full object-contain dark:ring-1 dark:ring-white/25"
    />
  );
}

// a long name hides on a phone (screen readers still get it), the badge already spells it out
export function Wordmark({
  name,
  marks = ["detailing"],
  long = false,
  onDark = false,
}: {
  name: string;
  marks?: Mark[];
  long?: boolean;
  // bigger, with a faint rim so the black WGD disc doesn't sink into a black page
  onDark?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="flex shrink-0 items-center gap-1.5">
        {marks.map((m) => (
          // the name beside it says who this is, so the picture stays silent
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={m}
            src={MARKS[m].src}
            alt=""
            width={MARKS[m].width}
            height={32}
            className={`object-contain ${onDark ? "size-11 rounded-full ring-1 ring-white/25" : "size-8"} ${long ? "max-sm:size-10" : ""}`}
          />
        ))}
      </span>
      <span
        className={`wg-display wg-slant text-base tracking-tight whitespace-nowrap ${long ? "max-sm:sr-only" : ""}`}
      >
        {name}
      </span>
    </span>
  );
}
