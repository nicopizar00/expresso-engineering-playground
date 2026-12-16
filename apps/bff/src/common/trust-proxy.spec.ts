import { describe, expect, it } from "vitest";
import { parseTrustProxyHops } from "./trust-proxy";

describe("parseTrustProxyHops", () => {
  it.each([
    [undefined, 0],
    ["", 0],
    ["0", 0],
    ["1", 1],
    ["10", 10],
  ])("%j -> %d", (value, hops) => {
    expect(parseTrustProxyHops(value)).toBe(hops);
  });

  it.each(["-1", "1.5", "11", "true", " 1"])("rejects %j", (value) => {
    expect(() => parseTrustProxyHops(value)).toThrow(/TRUST_PROXY_HOPS/);
  });
});
