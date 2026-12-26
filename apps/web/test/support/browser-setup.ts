import { afterEach } from "vitest";

const browserBackend: { url: string | null } = { url: null };

// the browser client resolves /api/... against the page and fetches it; here that goes to the fake backend
export function sendBrowserCallsTo(url: string | null) {
  browserBackend.url = url;
}

function bytesOf(blob: Blob) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

// Node's fetch can't send jsdom's FormData, so spell it out as multipart bytes
async function multipart(form: FormData) {
  const boundary = "wg-test-boundary";
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") {
      parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    } else {
      const head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${value.name}"\r\nContent-Type: ${value.type || "application/octet-stream"}\r\n\r\n`;
      parts.push(encoder.encode(head), await bytesOf(value), encoder.encode("\r\n"));
    }
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  return { body, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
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
    if (init?.body instanceof FormData) init = { ...init, ...(await multipart(init.body)) };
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

  // jsdom lays nothing out, so there's nothing to watch
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  // the API tests share the CPU in a full run, so give screens longer than the default second
  const { configure } = await import("@testing-library/react");
  configure({ asyncUtilTimeout: 5_000 });

  afterEach(async () => {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
  });
}
