// a missing or bad setting stops the server as it starts, not on the first request
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { serverEnv } = await import("@/lib/server/env");
  serverEnv();
}
