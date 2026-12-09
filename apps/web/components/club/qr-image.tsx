// a QR the backend drew as SVG, on white so it scans in dark mode too
export function QrImage({ svg, alt, className }: { svg: string; alt: string; className: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- an inline SVG from our own backend
    <img
      src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
      alt={alt}
      className={`rounded-md bg-white ${className}`}
    />
  );
}
