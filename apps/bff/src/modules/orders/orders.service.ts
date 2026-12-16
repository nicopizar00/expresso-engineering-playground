import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from "@nestjs/common";
// TODO(vercel-build): @prisma/client types require `prisma generate` — ensured by package.json#build
import type {
  Order as DbOrder,
  OrderLine as DbOrderLine,
} from "@prisma/client";
import { trace, SpanStatusCode, type Span } from "@opentelemetry/api";
import { PrismaService } from "../../prisma.service";
import { DomainEventsService } from "../../core/domain-events/domain-events.service";
import {
  DEFAULT_COOL_DOWN_SECONDS,
  ORDER_COOL_DOWN_MS,
  coolsAt,
  temperatureOf,
} from "./order-temperature";
import { compareOrderKeys, type OrderKey } from "./order-cursor";
import type {
  CreateOrderInput,
  Order,
  OrderLine,
  OrderStatusResponse,
  StoredOrder,
} from "./orders.types";

const tracer = trace.getTracer("orders.service");

const ACCOUNT_ORDERS_MAX = 100;

// Ids come from an in-memory counter, so during a rolling deploy the old
// instance can use ids this one still counts as free.
const MAX_ORDER_ID_ATTEMPTS = 25;

function ownerOf(row: DbOrder): StoredOrder["owner"] {
  if (row.ownerUsername) return { username: row.ownerUsername };
  if (row.ownerEmail) return { email: row.ownerEmail };
  return null;
}

function toOrder(row: DbOrder & { lines: DbOrderLine[] }): StoredOrder {
  return {
    orderId: row.orderId,
    customerName: row.customerName,
    owner: ownerOf(row),
    lines: row.lines.map(
      (l): OrderLine => ({
        productId: l.productId,
        name: l.name,
        quantity: l.quantity,
        unitPrice: { amountMinor: l.unitAmountMinor, currency: l.unitCurrency },
        lineTotal: { amountMinor: l.lineAmountMinor, currency: l.lineCurrency },
      }),
    ),
    total: { amountMinor: row.totalAmountMinor, currency: row.totalCurrency },
    placedAt: row.placedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Prisma raises P2002 when a unique constraint is violated. We catch it on
// `clientRequestId` to detect concurrent retries that lost the race to insert,
// and on `orderId` to skip ids another instance already used.
function isUniqueViolation(err: unknown, target: string): boolean {
  const e = err as { code?: string; meta?: { target?: string[] | string } };
  if (e?.code !== "P2002") return false;
  const t = e.meta?.target;
  return Array.isArray(t) ? t.includes(target) : t === target;
}

@Injectable()
export class OrdersService implements OnModuleInit {
  private readonly logger = new Logger(OrdersService.name);
  private cache: StoredOrder[] = [];
  // orderId → the same object the cache holds; orders never change once
  // created, so the two stay in step through onModuleInit and insertSorted.
  private byId = new Map<string, StoredOrder>();
  // Idempotency index: clientRequestId → orderId. Lets a retried checkout
  // short-circuit before the seq/insert work even runs.
  private idempotencyIndex = new Map<string, string>();
  // Session index: orderId → owning session id. Kept beside the cache (not
  // on StoredOrder) so the owner can never leak into a serialized Order.
  private sessionIndex = new Map<string, string>();
  private nextOrderSeq = 1;

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    @Optional()
    @Inject(ORDER_COOL_DOWN_MS)
    private readonly coolDownMs: number = DEFAULT_COOL_DOWN_SECONDS * 1000,
  ) {}

  // TODO(next-steps/orders-scaling): loads every order at startup and keeps
  // them all in memory; the cache grows with every load run.
  async onModuleInit() {
    const rows = await this.prisma.order.findMany({
      include: { lines: true },
      orderBy: [{ placedAt: "asc" }, { orderId: "asc" }],
    });
    // Kept in (placedAt, orderId) order so a page is a slice, not a sort.
    this.cache = rows.map(toOrder);
    this.byId = new Map(this.cache.map((o) => [o.orderId, o]));
    for (const row of rows) {
      if (row.clientRequestId) {
        this.idempotencyIndex.set(row.clientRequestId, row.orderId);
      }
      if (row.sessionId) {
        this.sessionIndex.set(row.orderId, row.sessionId);
      }
    }
    const maxSeq = this.cache
      .map((o) => {
        const m = o.orderId.match(/^ord_(\d+)$/);
        return m ? parseInt(m[1]!, 10) : 0;
      })
      .reduce((a, b) => Math.max(a, b), 0);
    this.nextOrderSeq = maxSeq + 1;
  }

  // Lookup for idempotent replay. Returns undefined when the key is unknown
  // or has not been associated with an order yet.
  findByClientRequestId(clientRequestId: string): Order | undefined {
    const orderId = this.idempotencyIndex.get(clientRequestId);
    if (!orderId) return undefined;
    const order = this.byId.get(orderId);
    return order && this.withTemperature(order);
  }

  private withTemperature(order: StoredOrder, now = new Date()): Order {
    const placedAt = new Date(order.placedAt);
    return {
      ...order,
      temperature: temperatureOf(placedAt, now, this.coolDownMs),
      coolsAt: coolsAt(placedAt, this.coolDownMs).toISOString(),
    };
  }

  // Every order, newest first.
  listAll(): ReadonlyArray<Order> {
    const now = new Date();
    return [...this.cache].reverse().map((o) => this.withTemperature(o, now));
  }

  // Newest first: up to `limit` orders strictly older than `cursor` (or the
  // newest orders without one). `next` is the key of the oldest returned
  // order while older orders remain.
  listPage(options: { cursor?: OrderKey; limit: number }): {
    items: ReadonlyArray<Order>;
    next: OrderKey | null;
  } {
    const end = options.cursor
      ? this.firstIndexAtOrAfter(options.cursor)
      : this.cache.length;
    const start = Math.max(0, end - options.limit);
    const now = new Date();
    const items = this.cache
      .slice(start, end)
      .reverse()
      .map((o) => this.withTemperature(o, now));
    const oldest = this.cache[start];
    const next =
      start > 0 && oldest
        ? { placedAt: oldest.placedAt, orderId: oldest.orderId }
        : null;
    return { items, next };
  }

  private firstIndexAtOrAfter(key: OrderKey): number {
    let lo = 0;
    let hi = this.cache.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareOrderKeys(this.cache[mid]!, key) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // New orders almost always belong at the end; the search keeps the order
  // right when one does not (clock skew, a concurrent-retry winner).
  private insertSorted(order: StoredOrder): void {
    let lo = 0;
    let hi = this.cache.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareOrderKeys(this.cache[mid]!, order) <= 0) lo = mid + 1;
      else hi = mid;
    }
    this.cache.splice(lo, 0, order);
    this.byId.set(order.orderId, order);
  }

  // Reads Postgres (not the cache) so orders placed for this username/email
  // before the account existed are always found. Newest first, at most
  // ACCOUNT_ORDERS_MAX; paging waits until an account holds more.
  async listForAccount(user: {
    username: string;
    email: string;
  }): Promise<ReadonlyArray<Order>> {
    const rows = await this.prisma.order.findMany({
      where: {
        OR: [{ ownerUsername: user.username }, { ownerEmail: user.email }],
      },
      include: { lines: true },
      orderBy: [{ placedAt: "desc" }, { orderId: "desc" }],
      take: ACCOUNT_ORDERS_MAX,
    });
    const now = new Date();
    return rows.map((row) => this.withTemperature(toOrder(row), now));
  }

  // Newest first. Orders without a session (seed, pre-session history) are
  // never anyone's — they only appear in listAll().
  listForSession(sessionId: string): ReadonlyArray<Order> {
    const now = new Date();
    return this.cache
      .filter((o) => this.sessionIndex.get(o.orderId) === sessionId)
      .sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt))
      .map((o) => this.withTemperature(o, now));
  }

  get(orderId: string): Order {
    const order = this.byId.get(orderId);
    if (!order) {
      throw new NotFoundException(`order ${orderId} not found`);
    }
    return this.withTemperature(order);
  }

  // Always reads Postgres (bypassing the in-memory cache) so the status
  // path exercises a real database request end to end.
  async getStatus(orderId: string): Promise<OrderStatusResponse> {
    return tracer.startActiveSpan("orders.status", async (span) => {
      try {
        span.setAttribute("order.id", orderId);
        const row = await this.prisma.order.findUnique({
          where: { orderId },
          select: { orderId: true, placedAt: true },
        });
        if (!row) {
          throw new NotFoundException(`order ${orderId} not found`);
        }
        const now = new Date();
        const temperature = temperatureOf(row.placedAt, now, this.coolDownMs);
        span.setAttribute("order.temperature", temperature);
        return {
          orderId: row.orderId,
          temperature,
          placedAt: row.placedAt.toISOString(),
          coolsAt: coolsAt(row.placedAt, this.coolDownMs).toISOString(),
          checkedAt: now.toISOString(),
        };
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async create(input: CreateOrderInput): Promise<Order> {
    return tracer.startActiveSpan("orders.create", async (span) => {
      try {
        // Fast-path idempotent replay: caller retried with the same key.
        // No seq allocation, no insert.
        if (input.clientRequestId) {
          const replay = this.findByClientRequestId(input.clientRequestId);
          if (replay) {
            span.setAttribute("order.id", replay.orderId);
            span.setAttribute("order.idempotent_replay", true);
            this.logger.log(
              `idempotent replay key=${input.clientRequestId} order=${replay.orderId}`,
            );
            return replay;
          }
        }

        span.setAttribute("order.line_count", input.lines.length);

        let row: DbOrder & { lines: DbOrderLine[] };
        try {
          row = await this.insertWithNextId(input, span);
        } catch (err) {
          // Concurrent-retry race: another insert committed the same key
          // first, so ours failed on the unique index. Return the winner.
          if (
            input.clientRequestId &&
            isUniqueViolation(err, "clientRequestId")
          ) {
            const winner = await this.prisma.order.findUnique({
              where: { clientRequestId: input.clientRequestId },
              include: { lines: true },
            });
            if (winner) {
              const replay = toOrder(winner);
              if (!this.byId.has(replay.orderId)) {
                this.insertSorted(replay);
              }
              this.idempotencyIndex.set(input.clientRequestId, replay.orderId);
              if (winner.sessionId) {
                this.sessionIndex.set(winner.orderId, winner.sessionId);
              }
              span.setAttribute("order.id", replay.orderId);
              span.setAttribute("order.idempotent_replay", true);
              this.logger.log(
                `idempotent replay (race) key=${input.clientRequestId} order=${replay.orderId}`,
              );
              return this.withTemperature(replay);
            }
          }
          throw err;
        }

        const order = toOrder(row);
        this.insertSorted(order);
        if (row.sessionId) {
          this.sessionIndex.set(order.orderId, row.sessionId);
        }
        if (input.clientRequestId) {
          this.idempotencyIndex.set(input.clientRequestId, order.orderId);
        }
        this.logger.log(
          `order created id=${order.orderId} total=${input.total.amountMinor}`,
        );
        this.domainEvents.emit();
        return this.withTemperature(order);
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  private async insertWithNextId(
    input: CreateOrderInput,
    span: Span,
  ): Promise<DbOrder & { lines: DbOrderLine[] }> {
    for (let attempt = 1; ; attempt += 1) {
      const orderId = `ord_${String(this.nextOrderSeq).padStart(3, "0")}`;
      this.nextOrderSeq += 1;
      span.setAttribute("order.id", orderId);
      try {
        return await this.prisma.order.create({
          data: {
            orderId,
            clientRequestId: input.clientRequestId ?? null,
            customerName: input.customerName ?? null,
            sessionId: input.sessionId ?? null,
            ownerUsername: input.ownerUsername ?? null,
            ownerEmail: input.ownerEmail ?? null,
            totalAmountMinor: input.total.amountMinor,
            totalCurrency: input.total.currency,
            placedAt: new Date(),
            lines: {
              create: input.lines.map((line) => ({
                productId: line.productId,
                name: line.name,
                quantity: line.quantity,
                unitAmountMinor: line.unitPrice.amountMinor,
                unitCurrency: line.unitPrice.currency,
                lineAmountMinor: line.lineTotal.amountMinor,
                lineCurrency: line.lineTotal.currency,
              })),
            },
          },
          include: { lines: true },
        });
      } catch (err) {
        if (
          attempt >= MAX_ORDER_ID_ATTEMPTS ||
          !isUniqueViolation(err, "orderId")
        ) {
          throw err;
        }
        this.logger.warn(`order id ${orderId} is taken, trying the next one`);
      }
    }
  }
}
