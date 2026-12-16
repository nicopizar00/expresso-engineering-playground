import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// next.config.mjs reads the environment when it loads, so each case loads it
// afresh.
async function loadRedirects() {
  const { default: config } = await import("../../../next.config.mjs");
  return config.redirects();
}

describe("next.config redirects()", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is empty without BFF_PUBLIC_URL", async () => {
    vi.stubEnv("BFF_PUBLIC_URL", "");
    expect(await loadRedirects()).toEqual([]);
    // Vitest 1 cannot stub a variable as unset; unstubAllEnvs restores it.
    delete process.env.BFF_PUBLIC_URL;
    vi.resetModules();
    expect(await loadRedirects()).toEqual([]);
  });

  it("sends the event stream to BFF_PUBLIC_URL", async () => {
    vi.stubEnv("BFF_PUBLIC_URL", "https://bff.example/");
    expect(await loadRedirects()).toEqual([
      {
        source: "/api/bff/visualization/events",
        destination: "https://bff.example/visualization/events",
        permanent: false,
      },
    ]);
  });
});
