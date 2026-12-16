import { describe, expect, it } from "vitest";
import { toPublicOrder } from "./public-owner";
import type { Order, OrderOwner } from "./orders.types";

const ORDER: Order = {
  orderId: "ord_001",
  customerName: null,
  owner: null,
  lines: [],
  total: { amountMinor: 180, currency: "EUR" },
  placedAt: "2026-05-14T12:00:00.000Z",
  updatedAt: "2026-05-14T12:00:00.000Z",
  temperature: "hot",
  coolsAt: "2026-05-14T12:05:00.000Z",
};

describe("toPublicOrder", () => {
  it.each<[OrderOwner, OrderOwner]>([
    [{ email: "cara@example.test" }, { email: "c***@***" }],
    [{ username: "ana" }, { username: "ana" }],
    [null, null],
  ])("%j -> %j", (owner, expected) => {
    expect(toPublicOrder({ ...ORDER, owner }).owner).toEqual(expected);
  });

  it("changes nothing but the owner", () => {
    expect(
      toPublicOrder({ ...ORDER, owner: { email: "cara@example.test" } }),
    ).toEqual({ ...ORDER, owner: { email: "c***@***" } });
  });
});
