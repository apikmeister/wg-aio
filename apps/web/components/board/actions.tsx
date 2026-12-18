"use client";

import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Button, CloseButton } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useProblemText } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { Board } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

const clock = (iso: string, locale: string) => formatMyt(iso, locale, "time");

type Retry = { bookingId: string; label: string; bayId: string; bayCode: string; starts: string[] };

type Move = { bookingId: string; label: string; bayId: string; start: string };

type Notice = { tone: "done"; lines: string[]; undo?: Move } | { tone: "problem"; error: unknown; retry: Retry | null };
type Extend = { jobId: string; label: string; steps: number };
type Pull = { entryId: string; label: string; bayId?: string };

// every action on the board goes through here, and its outcome is said in one place above the timeline
function useActions(board: Board) {
  const t = useTranslations("board.actions");
  const tBoard = useTranslations("board");
  const vehicleLabel = useVehicleLabel();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<Notice | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["board"] });
  const range = (r: { start: string; end: string }) => `${clock(r.start, locale)}–${clock(r.end, locale)}`;
  const common = { onMutate: () => setNotice(null), onSettled: () => void refresh() };

  // where the Booking sits now, for Undo; never after a clash fix, which would bring the clash back
  const placeOf = (m: Move): Move | null => {
    for (const b of board.bays) {
      const item = b.items.find((i) => i.id === m.bookingId);
      if (item) return { ...m, bayId: b.id, start: item.start };
    }
    return null;
  };

  const move = useMutation({
    ...common,
    mutationFn: ({ to }: { to: Move; from: Move | null }) =>
      dataOrThrow(
        api.PATCH("/api/admin/bookings/{id}/bay-time", {
          params: { path: { id: to.bookingId } },
          body: { bayId: to.bayId, start: to.start },
        }),
      ),
    onSuccess: (r, { to: m, from }) =>
      setNotice({
        tone: "done",
        lines: [t("moved", { vehicle: m.label, bay: r.bayCode, time: range(r) })],
        ...(from ? { undo: from } : {}),
      }),
    onError: (error, { to: m }) => {
      // the server's next starts are for the Bay it was dropped on
      const { slug, nextStarts = [] } = problemInfo(error);
      const bayCode = board.bays.find((b) => b.id === m.bayId)?.code ?? "";
      const retry =
        slug === "just-taken" && nextStarts.length > 0
          ? { bookingId: m.bookingId, label: m.label, bayId: m.bayId, bayCode, starts: nextStarts }
          : null;
      setNotice({ tone: "problem", error, retry });
    },
  });

  const extend = useMutation({
    ...common,
    mutationFn: (e: Extend) =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/extend", { params: { path: { id: e.jobId } }, body: { steps: e.steps } }),
      ),
    onSuccess: (r, e) => {
      const name = (id: string) => {
        const item = board.bays.flatMap((b) => b.items).find((i) => i.id === id);
        return item ? vehicleLabel(item.vehicle) : tBoard("noVehicle");
      };
      const lines = [t("extended", { vehicle: e.label, time: clock(r.end, locale) })];
      for (const m of r.moved) lines.push(t("movedAlong", { vehicle: name(m.bookingId), bay: m.bayCode }));
      if (r.clash) lines.push(t("clashed", { vehicle: name(r.clash.bookingId), time: clock(r.end, locale) }));
      setNotice({ tone: "done", lines });
    },
    onError: (error) => setNotice({ tone: "problem", error, retry: null }),
  });

  const undo = useMutation({
    ...common,
    mutationFn: (u: { bookingId: string; label: string }) =>
      dataOrThrow(api.POST("/api/admin/bookings/{id}/undo-no-show", { params: { path: { id: u.bookingId } } })),
    onSuccess: (r, u) =>
      setNotice({ tone: "done", lines: [t("undone", { vehicle: u.label, bay: r.bayCode, time: range(r) })] }),
    onError: (error) => setNotice({ tone: "problem", error, retry: null }),
  });

  const pull = useMutation({
    ...common,
    mutationFn: (p: Pull) =>
      dataOrThrow(
        api.POST("/api/admin/walk-ins/{id}/assign", {
          params: { path: { id: p.entryId } },
          body: p.bayId ? { bayId: p.bayId } : {},
        }),
      ),
    onSuccess: (r, p) =>
      setNotice({
        tone: "done",
        lines: r.job ? [t("pulled", { vehicle: p.label, bay: r.job.bayCode, time: range(r.job) })] : [],
      }),
    onError: (error) => setNotice({ tone: "problem", error, retry: null }),
  });

  const busy = move.isPending || extend.isPending || undo.isPending || pull.isPending;
  return {
    busy,
    notice,
    dismiss: () => setNotice(null),
    move: (m: Move, { undoable = false } = {}) => move.mutate({ to: m, from: undoable ? placeOf(m) : null }),
    moveBack: (m: Move) => move.mutate({ to: m, from: null }),
    extend: (e: Extend) => extend.mutate(e),
    undo: (u: { bookingId: string; label: string }) => undo.mutate(u),
    pull: (p: Pull) => pull.mutate(p),
  };
}

export type BoardActions = ReturnType<typeof useActions>;

const ActionsContext = createContext<BoardActions | null>(null);

// null when the viewer can't act, as a Detailer can't
export const useBoardActions = () => useContext(ActionsContext);

export function BoardActionsProvider({ board, children }: { board: Board; children: ReactNode }) {
  const actions = useActions(board);
  return <ActionsContext.Provider value={board.view === "full" ? actions : null}>{children}</ActionsContext.Provider>;
}

export function ActionNotice() {
  const actions = useBoardActions();
  const t = useTranslations("board.actions");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const problemText = useProblemText();
  if (!actions?.notice) return null;
  const { notice, dismiss, move, moveBack, busy } = actions;

  if (notice.tone === "done") {
    const { undo } = notice;
    return (
      <div
        role="status"
        aria-label={t("noticeLabel")}
        className="flex items-start justify-between gap-3 rounded-md border border-success/40 bg-success-soft px-3 py-2 text-sm text-success-soft-foreground"
      >
        <div className="flex min-w-0 flex-col gap-1">
          {notice.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {undo && (
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => moveBack(undo)}>
              {t("undoMove")}
            </Button>
          )}
          <CloseButton aria-label={t("dismiss")} onPress={dismiss} />
        </div>
      </div>
    );
  }

  const problem = problemInfo(notice.error);
  const { retry } = notice;
  return (
    <div role="alert">
      <Alert status="danger">
        <Alert.Indicator />
        <Alert.Content className="flex flex-col items-start gap-2">
          <Alert.Title>{problemText(problem)}</Alert.Title>
          {retry && (
            <>
              <Alert.Description>{t("nextStarts", { bay: retry.bayCode })}</Alert.Description>
              <div className="flex flex-wrap gap-2">
                {retry.starts.map((start) => (
                  <Button
                    key={start}
                    size="sm"
                    variant="secondary"
                    isDisabled={busy}
                    onPress={() => move({ bookingId: retry.bookingId, label: retry.label, bayId: retry.bayId, start })}
                  >
                    {t("moveTo", { bay: retry.bayCode, time: clock(start, locale) })}
                  </Button>
                ))}
              </div>
            </>
          )}
          {problem.traceId && (
            <Alert.Description className="font-mono text-xs break-all">
              {tErrors("traceId", { id: problem.traceId })}
            </Alert.Description>
          )}
        </Alert.Content>
        <CloseButton aria-label={t("dismiss")} onPress={dismiss} />
      </Alert>
    </div>
  );
}
