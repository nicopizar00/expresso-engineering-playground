import { expect, it } from "vitest";
import { DEMO_SCENARIOS } from "./scenarios";

it("lists the six scenarios in order with their labels", () =>
  expect(DEMO_SCENARIOS.map((s) => [s.value, s.label])).toEqual([
    ["happy", "Happy Path"],
    ["loading", "Loading State"],
    ["empty", "Empty State"],
    ["error", "API Error"],
    ["cart-filled", "Cart Filled"],
    ["checkout-failure", "Checkout Fail"],
  ]));
