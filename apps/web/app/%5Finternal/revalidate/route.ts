import { revalidateTag } from "next/cache";
import { z } from "zod";
import { serverEnv } from "@/lib/server/env";
import { bearer, keyMatches } from "@/lib/server/keys";

const Body = z.strictObject({ tags: z.array(z.string().min(1).max(200)).min(1).max(200) });

export async function POST(request: Request) {
  if (!keyMatches(bearer(request.headers.get("authorization")), serverEnv().cacheRefreshKeys)) {
    // counted by the host's request log, never with the key
    console.warn("revalidate: rejected key");
    return new Response(null, { status: 401 });
  }

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });

  for (const tag of body.data.tags) revalidateTag(tag, { expire: 0 });
  return Response.json({ revalidated: body.data.tags.length });
}
