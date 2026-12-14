import { expect, it } from "vitest";
import { redactSessionIds } from "./redact";

it("hashes a session id to the first 8 hex chars of its SHA-256", () => {
  expect(redactSessionIds("cart add session=abc product=p qty=1")).toBe(
    "cart add session=ba7816bf product=p qty=1",
  );
});

it("hashes every session id in a message", () => {
  expect(redactSessionIds("a session=abc b session=abc")).toBe(
    "a session=ba7816bf b session=ba7816bf",
  );
});

it("leaves messages without a session id unchanged", () => {
  expect(redactSessionIds("GET /products 200 3ms")).toBe(
    "GET /products 200 3ms",
  );
});

it("leaves an empty session value unchanged", () => {
  expect(redactSessionIds("session= x")).toBe("session= x");
});
