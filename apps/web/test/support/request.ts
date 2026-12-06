import { NextRequest } from "next/server";

type Init = { method?: string; headers?: Record<string, string>; body?: string };

// a real server always sends Host, the Request constructor doesn't
export function fakeRequest(url: string, init: Init = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("host")) headers.set("host", new URL(url).host);
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: init.body }),
  });
}
