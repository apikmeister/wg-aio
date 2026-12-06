// drizzle wraps the driver error, so the code can sit on its cause
const pgCode = (e: unknown) =>
  ((e as { cause?: { code?: string } } | null)?.cause ?? (e as { code?: string } | null))?.code;

export const isUniqueViolation = (e: unknown) => pgCode(e) === "23505";
export const isExclusionViolation = (e: unknown) => pgCode(e) === "23P01";
export const isDeadlock = (e: unknown) => pgCode(e) === "40P01";
