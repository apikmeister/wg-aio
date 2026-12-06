import { NextRequest } from "next/server";

type Init = { method?: string; headers?: Record<string, string>; body?: string; socketIp?: string | null };

export const SOCKET_IP = "192.0.2.10";

// a real server always sends Host, and Next adds X-Forwarded-For only when it's missing
export function fakeRequest(url: string, init: Init = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("host")) headers.set("host", new URL(url).host);
  const socketIp = init.socketIp === undefined ? SOCKET_IP : init.socketIp;
  if (socketIp && !headers.has("x-forwarded-for")) headers.set("x-forwarded-for", socketIp);
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: init.body }),
  });
}
