import { useEffect, useRef } from "react";

// a heading that takes focus, and scrolls into view, when `on` turns true; `already` says it was before this mounted
export function useFocusWhen(on: boolean, already = on) {
  const ref = useRef<HTMLHeadingElement>(null);
  const was = useRef(already);
  useEffect(() => {
    if (on && !was.current && ref.current) {
      ref.current.focus({ preventScroll: true });
      ref.current.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
    was.current = on;
  }, [on]);
  return ref;
}
