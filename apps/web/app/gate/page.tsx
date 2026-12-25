import { notFound } from "next/navigation";
import { AccessGate } from "@/components/demo/access-gate";
import type { GateError } from "@/components/demo/access-gate";
import { gateUnreachable, onGate } from "@/lib/server/request";

type Search = Record<string, string | string[] | undefined>;

// only the reasons /enter sends back, never free text from the address
function gateError(search: Search): GateError | null {
  const slug = search.error;
  if (slug === "wrong-code" || slug === "invalid-token") return { slug };
  if (slug === "locked") {
    const retry = Number(search.retry);
    return Number.isInteger(retry) && retry > 0 ? { slug, retryAfterSeconds: retry } : { slug };
  }
  return null;
}

export default async function GatePage({ searchParams }: { searchParams: Promise<Search> }) {
  if (!(await onGate())) notFound();
  // the error page, not the code form, so a signed-in visitor isn't asked for the code again
  if (await gateUnreachable()) throw new Error("demo access check couldn't reach the backend");
  return <AccessGate initialError={gateError(await searchParams)} />;
}
