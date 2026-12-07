"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Checkbox, Input, Label, Radio, RadioGroup, TextArea, TextField } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { SIZE_CLASSES } from "@wg/contract/client";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import type { CheckInMatch } from "@/lib/jobs";
import { toIdentifier } from "@/lib/phone";
import { CheckedInJob } from "./checked-in-job";
import { QrScanner } from "./qr-scanner";

type SizeClass = (typeof SIZE_CLASSES)[number];
type Lookup = { qrToken: string } | { phone: string } | { plate: string };
type Note = "qrUnknown" | "noneToday" | "otherBranch" | "ownCustomer";

export function CheckInScreen({ job }: { job?: string | undefined }) {
  const t = useTranslations("checkIn");
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        {!job && <p className="text-muted">{t("lead")}</p>}
      </div>
      {job ? <CheckedInJob id={job} /> : <FindBooking />}
    </>
  );
}

// a phone is digits with maybe a +, spaces and dashes; anything else is a plate
const looksLikePhone = (v: string) => /^\+?[\d\s-]+$/.test(v) && v.replace(/\D/g, "").length >= 9;

function FindBooking() {
  const t = useTranslations("checkIn");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const [picked, setPicked] = useState<string | null>(null);

  if (branches.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (branches.isError) {
    if (problemInfo(branches.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
    return <ProblemState error={branches.error} onRetry={() => void branches.refetch()} />;
  }
  const list = branches.data.branches;
  const branch = list.find((b) => b.id === picked) ?? list[0];
  if (!branch) return <EmptyState title={t("refused")} />;

  return (
    <>
      {list.length > 1 && (
        <RadioGroup value={branch.id} onChange={setPicked} orientation="horizontal" className="flex flex-col gap-2">
          <Label>{t("branch")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {list.map((b) => (
              <Radio key={b.id} value={b.id}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{branchName(b, locale)}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </div>
        </RadioGroup>
      )}
      <Finder key={branch.id} branch={branch} />
    </>
  );
}

function Finder({ branch }: { branch: AdminBranch }) {
  const t = useTranslations("checkIn");
  const [matches, setMatches] = useState<CheckInMatch[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [search, setSearch] = useState("");

  const lookup = useMutation({
    mutationFn: (by: Lookup) =>
      dataOrThrow(api.POST("/api/admin/checkin/lookup", { body: { branchId: branch.id, ...by } })),
    onMutate: () => setNote(null),
    onSuccess: ({ bookings }, by) => {
      setMatches(bookings);
      setChosen(bookings.length === 1 ? bookings[0]!.id : null);
      if (bookings.length === 0) setNote("qrToken" in by ? "qrUnknown" : "noneToday");
    },
    onError: (error) => {
      const refusal = (error as { refusal?: string }).refusal;
      if (refusal === "other-branch") setNote("otherBranch");
      if (refusal === "own-customer") setNote("ownCustomer");
    },
  });

  const find = (e: FormEvent) => {
    e.preventDefault();
    const value = search.trim();
    if (!value) return;
    lookup.mutate(looksLikePhone(value) ? { phone: toIdentifier(value) } : { plate: value });
  };

  const selected = matches.find((m) => m.id === chosen);
  if (selected) {
    return (
      <>
        <BookingFound match={selected} />
        <CheckInForm match={selected} />
        <Button
          variant="ghost"
          className="self-start"
          onPress={() => {
            setMatches([]);
            setChosen(null);
          }}
        >
          {t("scanAnother")}
        </Button>
      </>
    );
  }

  const unexplained = lookup.isError && note === null;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="flex flex-col gap-3">
        <h2 className="wg-display text-lg font-bold">{t("scan")}</h2>
        <QrScanner onScan={(qrToken) => !lookup.isPending && lookup.mutate({ qrToken })} />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="wg-display text-lg font-bold">{t("search")}</h2>
        <form onSubmit={find} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <TextField value={search} onChange={setSearch} className="flex-1">
            <Label>{t("phoneOrPlate")}</Label>
            <Input autoComplete="off" placeholder={t("phoneOrPlateHint")} />
          </TextField>
          <Button type="submit" variant="secondary" isPending={lookup.isPending}>
            {t("searchButton")}
          </Button>
        </form>
        {note && (
          <Alert status={note === "otherBranch" || note === "ownCustomer" ? "danger" : "warning"}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t(`notes.${note}`)}</Alert.Title>
            </Alert.Content>
          </Alert>
        )}
        {unexplained && <ProblemAlert problem={problemInfo(lookup.error)} />}
        {matches.length > 1 && (
          <ul aria-label={t("matches")} className="flex flex-col gap-2">
            {matches.map((m) => (
              <li key={m.id}>
                <Button variant="secondary" fullWidth onPress={() => setChosen(m.id)}>
                  {m.code} · {m.vehicle.plate ?? vehicleName(m.vehicle)} · {m.customer.name}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function BookingFound({ match }: { match: CheckInMatch }) {
  const t = useTranslations("checkIn");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const id = useId();
  const time = `${formatMyt(match.start, locale, "time")}–${formatMyt(match.readyAt, locale, "time")}`;
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-accent bg-surface p-5"
    >
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("found")}
      </h2>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="wg-display text-2xl font-bold break-words">{match.customer.name}</p>
        <a href={`tel:${match.customer.phone}`} className="font-medium tabular-nums underline-offset-4 hover:underline">
          {match.customer.phone}
        </a>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted">{t("vehicle")}</dt>
          <dd className="break-words font-medium">{vehicleName(match.vehicle)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-muted">{t("plate")}</dt>
          <dd className="wg-display font-bold">{match.vehicle.plate ?? "—"}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-muted">{t("sizeClass")}</dt>
          <dd className="font-medium">{tSizes(match.vehicle.sizeClass)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-muted">{t("booking")}</dt>
          <dd className="font-medium">
            {match.code} · {time}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function CheckInForm({ match }: { match: CheckInMatch }) {
  const t = useTranslations("checkIn");
  const tSizes = useTranslations("club.sizes");
  const router = useRouter();
  const [mileage, setMileage] = useState("");
  const [notes, setNotes] = useState("");
  const [size, setSize] = useState<SizeClass>(match.vehicle.sizeClass);
  const [transfer, setTransfer] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);

  const km = mileage.replace(/\D/g, "");
  const ready = km !== "" && (match.termsToAccept === null || terms);

  const checkIn = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/bookings/{id}/check-in", {
          params: { path: { id: match.id } },
          body: {
            mileageKm: Number(km),
            ...(notes.trim() ? { damageNotes: notes.trim() } : {}),
            ...(size !== match.vehicle.sizeClass ? { sizeClass: size } : {}),
            ...(transfer ? { confirmTransferId: transfer } : {}),
            ...(match.termsToAccept !== null && terms ? { termsAcceptedVersion: match.termsToAccept } : {}),
          },
        }),
      ),
    onSuccess: (job) => router.replace(`/check-in?job=${job.id}`),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) checkIn.mutate();
  };
  const problem = checkIn.isError ? problemInfo(checkIn.error) : null;
  const problemText = problem && t.has(`problems.${problem.slug}`) ? t(`problems.${problem.slug}`) : undefined;

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-5 rounded-[var(--radius)] border border-border bg-surface p-5"
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField value={mileage} onChange={setMileage} isRequired>
          <Label>{t("mileage")}</Label>
          <Input inputMode="numeric" autoComplete="off" />
        </TextField>
        <RadioGroup
          value={size}
          onChange={(v) => setSize(v as SizeClass)}
          orientation="horizontal"
          className="flex flex-col gap-2"
        >
          <Label>{t("sizeClass")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {SIZE_CLASSES.map((s) => (
              <Radio key={s} value={s}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{tSizes(s)}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </div>
        </RadioGroup>
      </div>
      <TextField value={notes} onChange={setNotes}>
        <Label>{t("damageNotes")}</Label>
        <TextArea rows={3} placeholder={t("damageNotesHint")} />
      </TextField>

      {match.heldTransfers.map((h) => (
        <Checkbox key={h.id} isSelected={transfer === h.id} onChange={(on) => setTransfer(on ? h.id : null)}>
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label>{t("confirmTransfer", { name: h.toCustomer.name })}</Label>
          </Checkbox.Content>
        </Checkbox>
      ))}
      {match.termsToAccept !== null && (
        <Checkbox isSelected={terms} onChange={setTerms}>
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label>{t("termsAccepted", { name: match.customer.name, version: match.termsToAccept })}</Label>
          </Checkbox.Content>
        </Checkbox>
      )}

      {problem && <ProblemAlert problem={problem} text={problemText} />}
      <Button type="submit" variant="primary" className="self-start" isDisabled={!ready} isPending={checkIn.isPending}>
        {t("checkIn")}
      </Button>
    </form>
  );
}
