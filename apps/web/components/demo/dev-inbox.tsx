"use client";

import { useState } from "react";
import { Button, Chip, Label, ListBox, SearchField, Select, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { usePersonas } from "@/components/demo/personas";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { toIdentifier } from "@/lib/phone";

const CHANNELS = ["whatsapp", "sms", "email"] as const;
type Channel = (typeof CHANNELS)[number];
const ALL = "all";
const POLL_MS = 3000;

const CHANNEL_STYLE: Record<Channel, string> = {
  whatsapp: "border-l-4 border-l-[#25d366] bg-surface",
  sms: "border-l-4 border-l-[color:var(--muted)] bg-surface-secondary",
  email: "border border-border bg-surface",
};

export function DevInbox() {
  const t = useTranslations("demo");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const [channel, setChannel] = useState<Channel | typeof ALL>(ALL);
  const [customerId, setCustomerId] = useState<string>(ALL);
  // any Customer, not only the personas: the backend matches the number
  const [typedPhone, setTypedPhone] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const customers = usePersonas("club");

  const inbox = useInfiniteQuery({
    queryKey: ["demo", "inbox", channel, customerId, phone],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      dataOrThrow(
        api.GET("/api/demo/dev-inbox", {
          params: {
            query: {
              ...(channel === ALL ? {} : { channel }),
              ...(customerId === ALL ? {} : { customerId }),
              ...(phone ? { phone } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: POLL_MS,
  });

  const messages = inbox.data?.pages.flatMap((p) => p.messages) ?? [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-col gap-1.5">
          <span id="inbox-channel" className="text-sm font-medium">
            {t("filterChannel")}
          </span>
          <ToggleButtonGroup
            aria-labelledby="inbox-channel"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[channel]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked === ALL || CHANNELS.includes(picked as Channel)) setChannel(picked as Channel);
            }}
            className="flex-wrap"
          >
            <ToggleButton id={ALL}>{t("allChannels")}</ToggleButton>
            {CHANNELS.map((c) => (
              <ToggleButton key={c} id={c}>
                {t(c)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </div>
        <Select
          className="w-full sm:w-56"
          value={customerId}
          onChange={(key) => {
            if (key === null) return;
            setCustomerId(String(key));
            setTypedPhone("");
            setPhone(null);
          }}
        >
          <Label>{t("filterCustomer")}</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id={ALL} textValue={t("allCustomers")}>
                {t("allCustomers")}
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {(customers.data?.personas ?? []).map((p) => (
                <ListBox.Item key={p.id} id={p.id} textValue={p.name}>
                  {p.name}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        <SearchField
          className="w-full sm:w-56"
          value={typedPhone}
          onChange={setTypedPhone}
          onSubmit={(value) => {
            setCustomerId(ALL);
            setPhone(value.trim() ? toIdentifier(value) : null);
          }}
          onClear={() => setPhone(null)}
        >
          <Label>{t("filterPhone")}</Label>
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input inputMode="tel" placeholder={t("filterPhoneHint")} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
      </div>

      {inbox.isPending ? (
        <PageSkeleton label={tStates("loading")} />
      ) : inbox.isError && messages.length === 0 ? (
        <ProblemState error={inbox.error} onRetry={() => void inbox.refetch()} />
      ) : messages.length === 0 ? (
        <EmptyState title={t("inboxEmpty")} body={t("inboxEmptyBody")} />
      ) : (
        <>
          <ul aria-label={t("inboxTitle")} className="flex flex-col gap-3">
            {messages.map((m) => (
              <li key={m.id} className={`flex flex-col gap-2 rounded-[var(--radius)] p-4 ${CHANNEL_STYLE[m.channel]}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Chip size="sm" variant="soft">
                    {t(m.channel)}
                  </Chip>
                  <span className="min-w-0 break-all">{t("to", { address: m.toAddress })}</span>
                  <span lang={m.language} className="uppercase">
                    {m.language}
                  </span>
                  <time dateTime={m.sentAt} className="sm:ml-auto">
                    {formatMyt(m.sentAt, locale)}
                  </time>
                </div>
                <p lang={m.language} className="text-sm break-words whitespace-pre-wrap">
                  {m.body}
                </p>
                <p className="font-mono text-[11px] break-all text-muted">{m.event}</p>
              </li>
            ))}
          </ul>
          {inbox.hasNextPage && (
            <Button
              variant="outline"
              className="self-center"
              isPending={inbox.isFetchingNextPage}
              onPress={() => void inbox.fetchNextPage()}
            >
              {inbox.isFetchingNextPage ? t("loadingOlder") : t("loadOlder")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
