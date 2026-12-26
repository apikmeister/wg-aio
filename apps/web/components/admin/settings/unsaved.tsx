"use client";

import { useEffect, useState } from "react";
import { Button, Modal } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

// one edit not saved yet, as it reads to the person making it
export type Change = {
  key: string;
  where?: string | undefined;
  label: string;
  from: string;
  to: string;
  bad?: boolean;
};

// keeps the edits that differ from what's saved, in the order the fields show
export function changesOf<T>(
  rows: { key: string; where?: string | undefined; label: string; was: T; now: T }[],
  show: (value: T) => string,
  // a value that can't be saved as typed
  isBad: (value: T) => boolean = () => false,
): Change[] {
  return rows
    .filter((r) => show(r.was) !== show(r.now))
    .map((r) => ({
      key: r.key,
      where: r.where,
      label: r.label,
      from: show(r.was),
      to: show(r.now),
      bad: isBad(r.now),
    }));
}

const SHOWN = 8;

// what Save will change, old to new, so nothing goes out unseen
export function ChangeList({ changes }: { changes: Change[] }) {
  const t = useTranslations("settings.unsaved");
  if (changes.length === 0) return <p className="text-sm text-muted">{t("none")}</p>;
  const bad = changes.filter((c) => c.bad).length;
  if (bad > 0) return <p className="text-sm text-danger">{t("bad", { count: bad })}</p>;
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface-secondary p-3 text-sm">
      <p className="font-semibold">{t("count", { count: changes.length })}</p>
      <ul className="flex flex-col gap-1">
        {changes.slice(0, SHOWN).map((c) => (
          <li key={c.key} className="flex flex-wrap gap-x-1.5 [overflow-wrap:anywhere]">
            <span>
              {c.where ? `${c.where} · ` : ""}
              {c.label}:
            </span>
            <span className="text-muted line-through">{c.from || t("empty")}</span>
            <span aria-hidden>→</span>
            <span className="sr-only">{t("to")}</span>
            <span className="font-semibold">{c.to || t("empty")}</span>
          </li>
        ))}
      </ul>
      {changes.length > SHOWN && <p className="text-muted">{t("more", { count: changes.length - SHOWN })}</p>}
    </div>
  );
}

// leaving with edits not saved asks first: links inside the app, and closing or reloading the tab
export function LeaveGuard({ dirty }: { dirty: boolean }) {
  const t = useTranslations("settings.unsaved");
  const router = useRouter();
  const [going, setGoing] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    // capture runs before Next's own link handler, so the page stays put until they choose
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.download) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      // a page can hold several forms, each with its own guard: one question is enough
      e.stopImmediatePropagation();
      setGoing(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  return (
    <Modal.Backdrop isOpen={going !== null} onOpenChange={(open) => !open && setGoing(null)}>
      <Modal.Container placement="auto" size="sm">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Heading className="wg-display text-xl font-semibold">{t("leaveTitle")}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <p className="text-sm">{t("leaveBody")}</p>
          </Modal.Body>
          <Modal.Footer className="flex flex-wrap gap-2">
            <Button variant="primary" onPress={() => setGoing(null)}>
              {t("stay")}
            </Button>
            <Button
              variant="danger-soft"
              onPress={() => {
                const to = going;
                setGoing(null);
                if (to) router.push(to);
              }}
            >
              {t("leave")}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
