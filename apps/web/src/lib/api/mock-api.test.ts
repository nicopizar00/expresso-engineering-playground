import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpressoApiError, expressoApi, setMockScenario } from "./expresso-api";

// Demo Mode: expressoApi routes every call to the in-browser mock client.
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "true");
  setMockScenario("happy");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const CUP = {
  productId: "prod_espresso",
  sku: "SKU-ESP-01",
  name: "Cup of Coffee",
  description: "The one orderable product in this slice.",
  category: "drink",
  price: { amountMinor: 180, currency: "EUR" },
};

const addCup = () =>
  expressoApi.addCartItem({ productId: CUP.productId, quantity: 1 });

async function rejection(call: Promise<unknown>): Promise<ExpressoApiError> {
  const err = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ExpressoApiError);
  return err as ExpressoApiError;
}

function messageOf(err: ExpressoApiError): unknown {
  return (err.body as { error?: { message?: unknown } } | null)?.error?.message;
}

describe("Demo Mode mock client", () => {
  it("lists the seeded product", async () => {
    expect((await expressoApi.getProducts()).items).toEqual([CUP]);
  });

  it("adds the cup, then refuses a second add with a 409", async () => {
    const cart = await addCup();
    expect(cart.items).toHaveLength(1);
    expect(cart.itemCount).toBe(1);
    expect(cart.total).toEqual({ amountMinor: 180, currency: "EUR" });

    const err = await rejection(addCup());
    expect(err.status).toBe(409);
    expect(messageOf(err)).toBe(
      "cart already holds the one allowed cup; place the order or wait for it to clear",
    );
    expect((await expressoApi.getCart()).itemCount).toBe(1);
  });

  it("refuses a quantity other than 1 with a 400", async () => {
    const err = await rejection(
      expressoApi.addCartItem({ productId: CUP.productId, quantity: 2 }),
    );
    expect(err.status).toBe(400);
    expect(messageOf(err)).toBe("quantity must be exactly 1");
  });

  it("refuses an unknown product with a 404", async () => {
    const err = await rejection(
      expressoApi.addCartItem({ productId: "prod_espresso_001", quantity: 1 }),
    );
    expect(err.status).toBe(404);

    setMockScenario("empty");
    expect((await rejection(addCup())).status).toBe(404);
  });

  it("refuses a quantity change and a removal of the cup with a 409", async () => {
    const { items } = await addCup();
    const itemId = items[0]!.itemId;

    const update = await rejection(
      expressoApi.updateCartItem(itemId, { quantity: 2 }),
    );
    expect(update.status).toBe(409);
    expect(messageOf(update)).toBe(
      "cannot change quantity to 2; once selected, only Place Order is allowed",
    );

    const removal = await rejection(expressoApi.removeCartItem(itemId));
    expect(removal.status).toBe(409);
    expect(messageOf(removal)).toBe(
      "removal is not allowed once the cup is selected; place the order or wait for it to clear",
    );

    const unknown = await rejection(expressoApi.removeCartItem("ci_missing"));
    expect(unknown.status).toBe(404);
    expect(messageOf(unknown)).toBe("Cart item ci_missing not found");
  });

  it("fills the cart with the cup alone", async () => {
    setMockScenario("cart-filled");
    const cart = await expressoApi.getCart();
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]).toMatchObject({
      productId: CUP.productId,
      name: CUP.name,
      quantity: 1,
      lineTotal: { amountMinor: 180, currency: "EUR" },
    });
    expect(cart.total).toEqual({ amountMinor: 180, currency: "EUR" });

    setMockScenario("happy");
    expect((await addCup()).itemCount).toBe(1);
  });

  it("places the order and frees the cart", async () => {
    const { cartId } = await addCup();
    const placed = await expressoApi.checkout({ cartId: cartId! });
    expect(placed.total).toEqual({ amountMinor: 180, currency: "EUR" });
    expect((await addCup()).itemCount).toBe(1);
  });

  it("finds the seeded order", async () => {
    const order = await expressoApi.getOrderById("ord_demo");
    expect(order.customerName).toBe("Demo Customer");
    expect(order.total).toEqual({ amountMinor: 560, currency: "EUR" });
    expect(order.lines).toHaveLength(2);

    expect(
      (await rejection(expressoApi.getOrderById("ord_sample_001"))).status,
    ).toBe(404);
  });
});
