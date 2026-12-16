#!/usr/bin/env node
// Check a hosted demo end to end. Places one real order on every run.
//
//   node scripts/demo/check.mjs https://<web-domain>
//
// Exits 0 only when every check passes.

// Long enough for a sleeping free-tier service to start.
const REQUEST_TIMEOUT_MS = 120_000;
// Reserved by RFC 2606, so it is nobody's address.
const RECIPIENT = "demo-check@example.com";
const MASKED_EMAIL = /^.\*\*\*@\*\*\*$/u;

const { origin: WEB, protocol } = parseWebUrl(process.argv[2]);
let failures = 0;

function parseWebUrl(value) {
  const url = URL.parse(value ?? "");
  if (!url || !/^https?:$/.test(url.protocol)) {
    console.error("Usage: node scripts/demo/check.mjs <web-url>");
    process.exit(2);
  }
  return url;
}

function request(url, init = {}) {
  return fetch(new URL(url, WEB), {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...init,
  });
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function expectStatus(res, status) {
  if (res.status === status) return;
  const body = (await res.text()).slice(0, 200);
  throw new Error(`expected ${status}, got ${res.status}: ${body}`);
}

// Returns what `run` returns, or undefined when it failed.
async function check(name, run) {
  const start = performance.now();
  let result;
  let failure = "";
  try {
    result = await run();
  } catch (err) {
    failures += 1;
    // A refused connection carries a code and an empty message.
    failure = `: ${err.cause?.message || err.cause?.code || err.message}`;
  }
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`${failure ? "FAIL" : "ok  "} ${name} (${seconds} s)${failure}`);
  return result;
}

for (const path of [
  "/",
  "/viz/index.html",
  "/viz/models/classic_espreso_cup.glb",
]) {
  await check(`GET ${path}`, async () => {
    const res = await request(path);
    await expectStatus(res, 200);
    await res.arrayBuffer();
  });
}

const product = await check("the catalog has one product", async () => {
  const res = await request("/api/bff/products");
  await expectStatus(res, 200);
  const { items } = await res.json();
  expect(items.length === 1, `expected 1 product, got ${items.length}`);
  return items[0];
});

const cart = await check("a cup goes into the cart", async () => {
  expect(product, "needs the catalog");
  const res = await request("/api/bff/cart/items", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productId: product.productId, quantity: 1 }),
  });
  await expectStatus(res, 201);
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("sid="));
  expect(cookie, "no sid cookie");
  expect(
    protocol !== "https:" || /;\s*Secure/i.test(cookie),
    "the sid cookie has no Secure attribute; check TRUST_PROXY_HOPS",
  );
  const { cartId } = await res.json();
  return { cartId, cookie: cookie.split(";")[0] };
});

const order = await check("an order can be placed", async () => {
  expect(cart, "needs the cart");
  const res = await request("/api/bff/orders", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cart.cookie },
    body: JSON.stringify({
      cartId: cart.cartId,
      orderFor: { type: "user", recipient: RECIPIENT },
    }),
  });
  await expectStatus(res, 201);
  return res.json();
});

await check("the order list masks emails", async () => {
  expect(order, "needs the order");
  const res = await request("/api/bff/orders?limit=100");
  await expectStatus(res, 200);
  const { items } = await res.json();
  const placed = items.find((o) => o.orderId === order.orderId);
  expect(placed, `${order.orderId} is not in the list`);
  expect(placed.owner?.email, `${order.orderId} has no owner email`);
  const exposed = items.filter(
    (o) => o.owner?.email && !MASKED_EMAIL.test(o.owner.email),
  );
  expect(exposed.length === 0, `${exposed.length} orders show a full email`);
});

await check("the event stream comes straight from the BFF", async () => {
  const redirect = await request("/api/bff/visualization/events", {
    redirect: "manual",
  });
  await expectStatus(redirect, 307);
  const target = redirect.headers.get("location") ?? "";
  expect(
    URL.parse(target)?.origin !== WEB && URL.canParse(target),
    `the redirect stays on the web origin: ${target}`,
  );
  const stream = await request(target, { headers: { origin: WEB } });
  await expectStatus(stream, 200);
  const allowed = stream.headers.get("access-control-allow-origin");
  expect(allowed === WEB, `CORS allows ${allowed}, not ${WEB}`);
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream.body) {
    text += decoder.decode(chunk, { stream: true });
    if (/^data:/m.test(text)) return;
  }
  throw new Error("the stream ended without a data frame");
});

console.log(
  failures === 0 ? "All checks passed." : `Failed checks: ${failures}.`,
);
process.exit(failures === 0 ? 0 : 1);
