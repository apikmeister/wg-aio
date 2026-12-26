"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  FieldError,
  Input,
  Label,
  Radio,
  RadioGroup,
  TextArea,
  TextField,
} from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { buttonVariants } from "@heroui/styles";
import { SIZE_CLASSES } from "@wg/contract/client";
import { Fact, Facts } from "@/components/facts";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { localName, vehicleName } from "@/lib/club";
import { formatRm, intlLocale } from "@/lib/format";
import { formatMytRange } from "@/lib/demo-time";
import type { CheckInMatch } from "@/lib/jobs";
import { toWholeKm } from "@/lib/mileage";
import { formatPhone, toIdentifier } from "@/lib/phone";
import { ARRIVAL_ROW, ArrivalCard, arrivalsOn, useTodayBoard } from "./arrivals";
import { CheckedInJob, CheckInSteps } from "./checked-in-job";
import { QrScanner } from "./qr-scanner";

type SizeClass = (typeof SIZE_CLASSES)[number];
type Lookup = { qrToken: string } | { phone: string } | { plate: string };
type Pick = Lookup | { booking: string };

// a car with no plate is found by its Customer's phone, read off the Booking
const customerPhone = async (id: string) =>
  (await dataOrThrow(api.GET("/api/admin/bookings/{id}", { params: { path: { id } } }))).customer.phone;
type Note = "qrUnknown" | "noneToday" | "otherBranch" | "ownCustomer";

type Opened = { plate?: string | undefined; phone?: string | undefined; branch?: string | undefined };

// a plate or phone in the address is looked up as the page opens
export function CheckInScreen({ job, ...opened }: { job?: string | undefined } & Opened) {
  const t = useTranslations("checkIn");
  // whether this Job was checked in here just now, rather than opened from a link
  const [found, setFound] = useState(!job);
  if (!job && !found) setFound(true);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        {!job && <p className="text-muted">{t("lead")}</p>}
      </div>
      {!job && <CheckInSteps at="carIn" />}
      {job ? <CheckedInJob id={job} fresh={found} /> : <FindBooking {...opened} />}
    </>
  );
}

// a phone is digits with maybe a +, spaces and dashes; anything else is a plate
const looksLikePhone = (v: string) => /^\+?[\d\s-]+$/.test(v) && v.replace(/\D/g, "").length >= 9;

function FindBooking({ plate, phone, branch: asked }: Opened) {
  const t = useTranslations("checkIn");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const [picked, setPicked] = useState<string | null>(asked ?? null);
  const first: First | null = phone?.trim()
    ? { text: phone.trim(), by: { phone: toIdentifier(phone.trim()) } }
    : plate?.trim()
      ? { text: plate.trim(), by: { plate: plate.trim() } }
      : null;

  if (branches.isPending) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (branches.isError) {
    if (problemInfo(branches.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
    return <ProblemState error={branches.error} onRetry={() => void branches.refetch()} />;
  }
  const list = branches.data.branches;
  const branch = list.find((b) => b.id === picked) ?? list[0];
  if (!branch) return <EmptyState title={t("refused")} />;
  const opensAt = list.find((b) => b.id === asked) ?? list[0];

  return (
    <>
      {list.length > 1 && (
        <RadioGroup value={branch.id} onChange={setPicked} orientation="horizontal" className="flex flex-col gap-2">
          <Label>{t("branch")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0">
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
      <Finder key={branch.id} branch={branch} first={branch.id === opensAt?.id ? first : null} />
    </>
  );
}

type First = { text: string; by: Lookup };

function Finder({ branch, first }: { branch: AdminBranch; first: First | null }) {
  const t = useTranslations("checkIn");
  const [matches, setMatches] = useState<CheckInMatch[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [camera, setCamera] = useState(true);
  const [search, setSearch] = useState(first?.text ?? "");
  // the arrival picked from today's list, so a plate on two Bookings still opens the right one
  const wanted = useRef<string | null>(null);

  const lookup = useMutation({
    mutationFn: async (by: Pick) => {
      const body = "booking" in by ? { phone: await customerPhone(by.booking) } : by;
      return dataOrThrow(api.POST("/api/admin/checkin/lookup", { body: { branchId: branch.id, ...body } }));
    },
    onMutate: () => setNote(null),
    onSuccess: ({ bookings }, by) => {
      setMatches(bookings);
      const picked = bookings.find((b) => b.id === wanted.current) ?? (bookings.length === 1 ? bookings[0] : null);
      setChosen(picked?.id ?? null);
      if (bookings.length === 0) setNote("qrToken" in by ? "qrUnknown" : "noneToday");
    },
    onError: (error) => {
      const refusal = (error as { refusal?: string }).refusal;
      if (refusal === "other-branch") setNote("otherBranch");
      if (refusal === "own-customer") setNote("ownCustomer");
    },
  });

  const lookedUp = useRef(false);
  const { mutate } = lookup;
  useEffect(() => {
    if (!first || lookedUp.current) return;
    lookedUp.current = true;
    mutate(first.by);
  }, [first, mutate]);

  const find = (e: FormEvent) => {
    e.preventDefault();
    const value = search.trim();
    if (!value) return;
    wanted.current = null;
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
    // no camera, no scan column: the search gets the room
    <div className={camera ? "grid gap-6 lg:grid-cols-2" : "flex w-full max-w-3xl flex-col gap-4"}>
      <section className="flex flex-col gap-3">
        {camera && <h2 className="wg-display text-lg font-bold">{t("scan")}</h2>}
        <QrScanner
          onScan={(qrToken) => !lookup.isPending && lookup.mutate({ qrToken })}
          onNoCamera={() => setCamera(false)}
        />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="wg-display text-lg font-bold">{t(camera ? "search" : "searchOnly")}</h2>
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
        {/* no Booking today: the car can still come in as a Walk-in */}
        {note === "noneToday" && (
          <div className="flex flex-wrap gap-2">
            <Link href="/walk-ins" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("noneTodayWalkIn")}
            </Link>
            <Link
              href={`/customers?${new URLSearchParams({ q: search.trim() })}`}
              className={buttonVariants({ variant: "tertiary", size: "sm" })}
            >
              {t("noneTodayCustomer")}
            </Link>
          </div>
        )}
        {unexplained && <ScreenProblem messages="checkIn" error={lookup.error} />}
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
        <ArrivingToday
          branchId={branch.id}
          onPick={(id, plate) => {
            wanted.current = id;
            lookup.mutate(plate ? { plate } : { booking: id });
          }}
        />
      </section>
    </div>
  );
}

function ArrivingToday({ branchId, onPick }: { branchId: string; onPick: (id: string, plate: string | null) => void }) {
  const t = useTranslations("checkIn");
  const headingId = useId();
  const board = useTodayBoard(branchId);
  if (!board.data) return null;
  const arrivals = arrivalsOn(board.data);

  return (
    <div className="flex flex-col gap-2 pt-2">
      <h3 id={headingId} className="font-semibold">
        {t("arriving")}
      </h3>
      {arrivals.length === 0 ? (
        <p className="text-sm text-muted">{t("noArrivals")}</p>
      ) : (
        <ul aria-labelledby={headingId} className="flex flex-col gap-2">
          {arrivals.map((a) => (
            <li key={a.id}>
              <button type="button" className={ARRIVAL_ROW} onClick={() => onPick(a.id, a.vehicle.plate)}>
                <ArrivalCard arrival={a} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BookingFound({ match }: { match: CheckInMatch }) {
  const t = useTranslations("checkIn");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const id = useId();
  const time = formatMytRange(match.start, match.readyAt, locale);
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
        <a
          href={`tel:${match.customer.phone}`}
          className="inline-flex items-center font-medium tabular-nums underline-offset-4 hover:underline pointer-coarse:min-h-11"
        >
          {formatPhone(match.customer.phone)}
        </a>
      </div>
      <Facts>
        <Fact label={t("vehicle")}>{vehicleName(match.vehicle)}</Fact>
        <Fact label={t("plate")}>{match.vehicle.plate ?? "—"}</Fact>
        <Fact label={t("sizeClass")}>{tSizes(match.vehicle.sizeClass)}</Fact>
        <Fact label={t("bay")}>{match.bay.code}</Fact>
        <Fact label={t("booking")}>
          {match.code} · {time}
        </Fact>
        {match.services.length > 0 && (
          <Fact label={t("services")}>
            {new Intl.ListFormat(intlLocale(locale)).format(match.services.map((s) => localName(s, locale)))}
            {match.totalSen > 0 && ` · ${formatRm(match.totalSen, locale)}`}
          </Fact>
        )}
      </Facts>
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
  const mileageInput = useRef<HTMLInputElement>(null);
  useEffect(() => mileageInput.current?.focus(), []);

  // anything but whole kilometres is a typo to fix, not to guess at
  const km = toWholeKm(mileage);
  const needTerms = match.termsToAccept !== null && !terms;
  const ready = km !== null && !needTerms;

  const checkIn = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/bookings/{id}/check-in", {
          params: { path: { id: match.id } },
          body: {
            mileageKm: km!,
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

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-5 rounded-[var(--radius)] border border-border bg-surface p-5"
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField value={mileage} onChange={setMileage} isRequired isInvalid={mileage.trim() !== "" && km === null}>
          <Label>{t("mileage")}</Label>
          <Input ref={mileageInput} inputMode="numeric" autoComplete="off" />
          <FieldError>{t("mileageWhole")}</FieldError>
        </TextField>
        <RadioGroup
          value={size}
          onChange={(v) => setSize(v as SizeClass)}
          orientation="horizontal"
          className="flex flex-col gap-2"
        >
          <Label>{t("sizeClass")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0">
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

      <ScreenProblem messages="checkIn" error={checkIn.error} />
      {km === null && <p className="text-sm font-medium">{t("needMileage")}</p>}
      {needTerms && <p className="text-sm font-medium">{t("needTerms")}</p>}
      <Button type="submit" variant="primary" className="self-start" isDisabled={!ready} isPending={checkIn.isPending}>
        {t("checkIn")}
      </Button>
    </form>
  );
}
