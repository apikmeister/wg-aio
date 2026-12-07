export const SECURITY_HEADERS = {
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=()",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function newNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
}

type CspOptions = { https: boolean; storageOrigin?: string | undefined };

export function contentSecurityPolicy(nonce: string, { https, storageOrigin }: CspOptions): string {
  // photos go straight to the bucket and come back as presigned links
  const storage = storageOrigin ? ` ${storageOrigin}` : "";
  // React only needs eval in dev, for its error overlay stacks
  const devEval = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devEval}`,
    `style-src 'self' 'nonce-${nonce}'`,
    // React Aria positions popovers and hides text with style attributes
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' blob: data:${storage}`,
    "font-src 'self'",
    `connect-src 'self'${storage}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function withSecurityHeaders<T extends Response>(res: T, csp?: string, { camera = false } = {}): T {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.headers.set(name, value);
  if (camera) res.headers.set("Permissions-Policy", "camera=(self)");
  if (csp) res.headers.set("Content-Security-Policy", csp);
  return res;
}
