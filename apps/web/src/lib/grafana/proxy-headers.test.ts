import { getMiddlewareMatchers } from "next/dist/build/analysis/get-page-static-info";
import { describe, expect, it } from "vitest";

import { config } from "../../../middleware";
import { isBlockedGrafanaPath, stripGrafanaCredentials } from "./proxy-headers";

describe("stripGrafanaCredentials", () => {
  it("removes credentials while preserving query headers and the original request", () => {
    const original = new Headers({
      Cookie: "grafana_session=bogus; sid=example",
      Authorization: "Basic example",
      Origin: "http://localhost:3000",
      "Content-Type": "application/json",
    });

    const forwarded = stripGrafanaCredentials(original);

    expect(Object.fromEntries(forwarded)).toEqual({
      "content-type": "application/json",
      origin: "http://localhost:3000",
    });
    expect(original.get("cookie")).toBe("grafana_session=bogus; sid=example");
    expect(original.get("authorization")).toBe("Basic example");
  });
});

describe("isBlockedGrafanaPath", () => {
  it.each([
    "/grafana/login",
    "/grafana/logout",
    "/grafana/logout/",
    "/grafana/LOGIN",
    "/grafana/%6cogin",
  ])("blocks %s", (pathname) => {
    expect(isBlockedGrafanaPath(pathname)).toBe(true);
  });

  it.each(["/grafana", "/grafana/api/ds/query", "/grafana/login-assets"])(
    "allows %s",
    (pathname) => {
      expect(isBlockedGrafanaPath(pathname)).toBe(false);
    },
  );
});

describe("Grafana middleware matcher", () => {
  const matchers = getMiddlewareMatchers(config.matcher, {});

  it.each(["/grafana", "/grafana/api/ds/query", "/Grafana/api/ds/query"])(
    "applies the credential policy to %s",
    (pathname) => {
      expect(
        matchers.some(({ regexp }) => new RegExp(regexp).test(pathname)),
      ).toBe(true);
    },
  );
});
