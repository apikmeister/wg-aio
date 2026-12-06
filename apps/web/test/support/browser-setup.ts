import { afterEach } from "vitest";

const browserBackend: { url: string | null } = { url: null };

// the browser client resolves /api/... against the page and fetches it; here that goes to the fake backend
export function sendBrowserCallsTo(url: string | null) {
  browserBackend.url = url;
}

if (typeof window !== "undefined") {
  const RealRequest = globalThis.Request;
  const realFetch = globalThis.fetch;

  class PageRequest extends RealRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" && input.startsWith("/") ? new URL(input, window.location.origin) : input, init);
    }
  }
  globalThis.Request = PageRequest as typeof Request;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new PageRequest(input, init);
    const url = new URL(request.url);
    if (!browserBackend.url || url.origin !== window.location.origin) return realFetch(request);
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    return realFetch(`${browserBackend.url}${url.pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      ...(hasBody ? { body: await request.text() } : {}),
    });
  };

  afterEach(async () => {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
  });
}
