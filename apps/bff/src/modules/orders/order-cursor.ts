// Keyset cursor for GET /orders. Orders sort by placedAt, then orderId:
// load runs write many orders in the same millisecond, so placedAt alone
// cannot mark a position. The cursor is opaque to clients: base64url of
// "<placedAt ISO>|<orderId>" for the oldest order of the previous page.

export interface OrderKey {
  readonly placedAt: string;
  readonly orderId: string;
}

const SEPARATOR = "|";

export function encodeOrderCursor(key: OrderKey): string {
  return Buffer.from(
    `${key.placedAt}${SEPARATOR}${key.orderId}`,
    "utf8",
  ).toString("base64url");
}

// Null for anything that does not decode to a valid key.
export function decodeOrderCursor(cursor: string): OrderKey | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const at = raw.indexOf(SEPARATOR);
  if (at <= 0) return null;
  const placedAt = raw.slice(0, at);
  const orderId = raw.slice(at + 1);
  if (!orderId || !Number.isFinite(Date.parse(placedAt))) return null;
  return { placedAt, orderId };
}

// Ascending: older first.
export function compareOrderKeys(a: OrderKey, b: OrderKey): number {
  const byTime = Date.parse(a.placedAt) - Date.parse(b.placedAt);
  if (byTime !== 0) return byTime;
  if (a.orderId === b.orderId) return 0;
  return a.orderId < b.orderId ? -1 : 1;
}
