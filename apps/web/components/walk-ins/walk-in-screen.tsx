"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { ActionNotice, BoardActionsProvider } from "@/components/board/actions";
import { QueueCard } from "@/components/board/queue-card";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { RegisterForm } from "@/components/walk-ins/register-form";
import type { SizeClass } from "@/components/customer-fields";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, mytDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";

const POLL_MS = 3000;

export function WalkInScreen({ branch }: { branch?: string | undefined }) {
  const t = useTranslations("walkIns");
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });

  const failed = [branches, clock].find((q) => q.isError);
  let body;
  if (failed) {
    body = <Failure error={failed.error} onRetry={() => void failed.refetch()} />;
  } else if (!branches.data || !clock.data) {
    body = <PageSkeleton label={t("loading")} rows={4} />;
  } else {
    const list = branches.data.branches;
    const chosen = list.find((b) => b.id === branch) ?? list[0];
    body = chosen ? (
      <BranchWalkIns branches={list} branch={chosen} today={mytDay(clock.data.now)} />
    ) : (
      <EmptyState title={t("noBranch")} />
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="max-w-prose text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </>
  );
}

type Props = { branches: AdminBranch[]; branch: AdminBranch; today: string };

function BranchWalkIns({ branches, branch, today }: Props) {
  const t = useTranslations("walkIns");
  const locale = useLocale();
  const [sizeClass, setSizeClass] = useState<SizeClass | null>(null);
  // the Bays to choose from and the Walk-in Queue, polled like the board
  const board = useQuery({
    queryKey: ["board", branch.id, today],
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/board", { params: { query: { branchId: branch.id, date: today } } })),
    refetchInterval: POLL_MS,
  });
  // until a Size Class is picked this is only for the Booking Terms, which are the same for all
  const priced = sizeClass ?? "M";
  const options = useQuery({
    queryKey: ["admin", "walk-in-options", branch.id, priced],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/admin/walk-ins/options", { params: { query: { branchId: branch.id, sizeClass: priced } } }),
      ),
    placeholderData: (previous) => previous,
  });
  const link = buttonVariants({ variant: "secondary", size: "sm" });

  const failed = [options, board].find((q) => q.isError && !q.data);
  if (failed) return <Failure error={failed.error} onRetry={() => void failed.refetch()} />;
  if (!options.data || !board.data) return <PageSkeleton label={t("loading")} rows={4} />;
  const stale = board.isError || options.isError;

  return (
    <>
      {stale && (
        <p role="status" className="text-sm text-danger">
          {t("stale")}
        </p>
      )}
      {branches.length > 1 && (
        <nav aria-label={t("branches")} className="flex flex-wrap gap-2">
          {branches.map((b) => (
            <Link
              key={b.id}
              href={`/walk-ins?branch=${b.id}`}
              aria-current={b.id === branch.id ? "page" : undefined}
              className={`${link} aria-[current=page]:bg-foreground aria-[current=page]:text-background`}
            >
              {branchName(b, locale)}
            </Link>
          ))}
        </nav>
      )}
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <RegisterForm
          // a fresh form per Branch
          key={branch.id}
          branchId={branch.id}
          options={options.data}
          loading={options.isPlaceholderData}
          board={board.data}
          sizeClass={sizeClass}
          onSizeClass={setSizeClass}
        />
        <BoardActionsProvider board={board.data}>
          <div className="flex min-w-0 flex-col gap-3">
            <ActionNotice />
            <QueueCard board={board.data} registerLink={false} />
          </div>
        </BoardActionsProvider>
      </div>
    </>
  );
}

function Failure({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("walkIns");
  if (problemInfo(error).slug === "forbidden") return <EmptyState title={t("refused")} />;
  return <ProblemState error={error} onRetry={onRetry} />;
}
