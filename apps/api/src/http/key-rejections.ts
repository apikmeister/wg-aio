export type KeyKind = "api" | "scheduler";

export type KeyRejections = {
  record(kind: KeyKind, at: { traceId: string; path: string }): void;
  count(kind: KeyKind): number;
};

// logs where and when, never the key that was sent
export function createKeyRejections(log: (line: string) => void = console.warn): KeyRejections {
  const counts: Record<KeyKind, number> = { api: 0, scheduler: 0 };
  return {
    record(kind, at) {
      counts[kind]++;
      log(JSON.stringify({ event: "key.rejected", kind, ...at }));
    },
    count: (kind) => counts[kind],
  };
}
