const MAX_HOPS = 10;

// How many reverse proxies in front of the BFF to trust for X-Forwarded-*.
// 0 ignores those headers, which any direct caller can forge. A host that ends
// TLS at its own proxy needs at least 1, or req.protocol stays "http" and the
// session cookies go out without Secure.
export function parseTrustProxyHops(value: string | undefined): number {
  if (value === undefined || value === "") return 0;
  const hops = /^\d+$/.test(value) ? Number(value) : NaN;
  if (Number.isNaN(hops) || hops > MAX_HOPS) {
    throw new Error(
      `TRUST_PROXY_HOPS must be an integer from 0 to ${MAX_HOPS}, got ${JSON.stringify(value)}`,
    );
  }
  return hops;
}
