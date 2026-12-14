import type { MockScenario } from "@/lib/api/expresso-api";

export const DEMO_SCENARIOS: readonly {
  value: MockScenario;
  label: string;
  description: string;
}[] = [
  {
    value: "happy",
    label: "Happy Path",
    description: "1 product, checkout success included",
  },
  {
    value: "loading",
    label: "Loading State",
    description: "2s delay to see loading UI",
  },
  {
    value: "empty",
    label: "Empty State",
    description: "Empty catalog, no orders",
  },
  {
    value: "error",
    label: "API Error",
    description: "Simulates 500/503 failures",
  },
  {
    value: "cart-filled",
    label: "Cart Filled",
    description: "The cup pre-added to cart",
  },
  {
    value: "checkout-failure",
    label: "Checkout Fail",
    description: "Checkout always fails",
  },
];
