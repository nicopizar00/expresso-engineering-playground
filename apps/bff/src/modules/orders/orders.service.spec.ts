import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Order as DbOrder,
  OrderLine as DbOrderLine,
} from "@prisma/client";
import { DomainEventsService } from "../../core/domain-events/domain-events.service";
import { PrismaService } from "../../prisma.service";
import { ORDER_COOL_DOWN_MS } from "./order-temperature";
import { OrdersService } from "./orders.service";
import type { CreateOrderInput } from "./orders.types";

const DB_ORDER: DbOrder & { lines: DbOrderLine[] } = {
  id: 1,
  orderId: "ord_demo",
  clientRequestId: null,
  customerName: "Demo Customer",
  sessionId: null,
  ownerUsername: null,
  ownerEmail: null,
  totalAmountMinor: 560,
  totalCurrency: "EUR",
  placedAt: new Date("2026-05-14T12:00:00.000Z"),
  updatedAt: new Date("2026-05-14T12:00:00.000Z"),
  lines: [
    {
      id: 1,
      orderId: "ord_demo",
      productId: "prod_espresso",
      name: "Espresso",
      quantity: 2,
      unitAmountMinor: 180,
      unitCurrency: "EUR",
      lineAmountMinor: 360,
      lineCurrency: "EUR",
    },
    {
      id: 2,
      orderId: "ord_demo",
      productId: "prod_cookie",
      name: "Cookie",
      quantity: 1,
      unitAmountMinor: 200,
      unitCurrency: "EUR",
      lineAmountMinor: 200,
      lineCurrency: "EUR",
    },
  ],
};

function makePrisma() {
  const prisma: any = {
    order: {
      findMany: vi.fn().mockResolvedValue([DB_ORDER]),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  return prisma;
}

function makeDomainEvents() {
  return { emit: vi.fn() };
}

async function makeService(
  prisma: ReturnType<typeof makePrisma>,
  domainEvents: ReturnType<typeof makeDomainEvents> = makeDomainEvents(),
) {
  const module = await Test.createTestingModule({
    providers: [
      OrdersService,
      { provide: PrismaService, useValue: prisma },
      { provide: DomainEventsService, useValue: domainEvents },
    ],
  }).compile();

  const service = module.get(OrdersService);
  await service.onModuleInit();
  return service;
}

describe("OrdersService", () => {
  let service: OrdersService;
  let prisma: ReturnType<typeof makePrisma>;
  let domainEvents: ReturnType<typeof makeDomainEvents>;

  beforeEach(async () => {
    prisma = makePrisma();
    domainEvents = makeDomainEvents();
    service = await makeService(prisma, domainEvents);
  });

  describe("onModuleInit()", () => {
    it("calls prisma.order.findMany with include and orderBy", async () => {
      expect(prisma.order.findMany).toHaveBeenCalledOnce();
      expect(prisma.order.findMany).toHaveBeenCalledWith({
        include: { lines: true },
        orderBy: [{ placedAt: "asc" }, { orderId: "asc" }],
      });
    });

    it("populates cache with mapped orders", async () => {
      const items = service.listAll();
      expect(items).toHaveLength(1);
      expect(items[0].orderId).toBe("ord_demo");
    });

    it("derives nextOrderSeq from max numeric orderId suffix", async () => {
      const newInput: CreateOrderInput = {
        customerName: "Test",
        lines: [],
        total: { amountMinor: 0, currency: "EUR" },
      };
      prisma.order.create.mockResolvedValue({
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
      });

      await service.create(newInput);
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: "ord_001",
          }),
        }),
      );
    });
  });

  describe("listAll()", () => {
    it("returns orders from the warm cache", () => {
      const result = service.listAll();
      expect(result).toHaveLength(1);
      expect(result[0].orderId).toBe("ord_demo");
    });

    it("returns the newest placedAt first without reordering the cache", async () => {
      const row = (orderId: string, placedAt: string) => ({
        ...DB_ORDER,
        orderId,
        placedAt: new Date(placedAt),
        updatedAt: new Date(placedAt),
      });
      prisma.order.create
        .mockResolvedValueOnce(row("ord_001", "2026-05-14T12:01:00Z"))
        .mockResolvedValueOnce(row("ord_002", "2026-05-14T12:02:00Z"));
      const input: CreateOrderInput = {
        lines: [],
        total: { amountMinor: 320, currency: "EUR" },
      };
      await service.create(input);
      await service.create(input);

      expect(service.listAll().map((o) => o.orderId)).toEqual([
        "ord_002",
        "ord_001",
        "ord_demo",
      ]);
      expect(service.get("ord_demo").orderId).toBe("ord_demo");
    });

    it("maps DB columns to the Order DTO shape", () => {
      const [order] = service.listAll();
      expect(order.customerName).toBe("Demo Customer");
      expect(order).not.toHaveProperty("status");
      expect(order).not.toHaveProperty("sessionId");
      expect(order.total).toEqual({ amountMinor: 560, currency: "EUR" });
      expect(order.lines).toHaveLength(2);
    });

    it("is synchronous — does not return a Promise", () => {
      expect(service.listAll()).not.toBeInstanceOf(Promise);
    });

    it("maps order line fields correctly", () => {
      const [order] = service.listAll();
      const [line1] = order.lines;
      expect(line1.productId).toBe("prod_espresso");
      expect(line1.name).toBe("Espresso");
      expect(line1.quantity).toBe(2);
      expect(line1.unitPrice).toEqual({ amountMinor: 180, currency: "EUR" });
      expect(line1.lineTotal).toEqual({ amountMinor: 360, currency: "EUR" });
    });

    it("converts placedAt and updatedAt to ISO strings", () => {
      const [order] = service.listAll();
      expect(typeof order.placedAt).toBe("string");
      expect(typeof order.updatedAt).toBe("string");
      expect(order.placedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(order.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe("listPage()", () => {
    const T = "2026-11-29T00:00:00.000Z";
    const row = (orderId: string, placedAt = T) => ({
      ...DB_ORDER,
      orderId,
      placedAt: new Date(placedAt),
      updatedAt: new Date(placedAt),
    });
    // Load runs write many orders in the same millisecond: 30 share T.
    const ids = Array.from({ length: 30 }, (_, i) => `ord_${101 + i}`);
    const idsDescending = [...ids].reverse();
    const input: CreateOrderInput = {
      lines: [],
      total: { amountMinor: 180, currency: "EUR" },
    };

    beforeEach(async () => {
      prisma.order.findMany.mockResolvedValue(ids.map((id) => row(id)));
      service = await makeService(prisma, domainEvents);
    });

    it("pages newest first with orderId breaking placedAt ties", () => {
      const p1 = service.listPage({ limit: 25 });
      expect(p1.items.map((o) => o.orderId)).toEqual(
        idsDescending.slice(0, 25),
      );
      expect(p1.next).not.toBeNull();
      const p2 = service.listPage({ cursor: p1.next!, limit: 25 });
      expect(p2.items.map((o) => o.orderId)).toEqual(idsDescending.slice(25));
      expect(p2.next).toBeNull();
    });

    it("keeps page 2 stable when newer orders arrive after page 1", async () => {
      const p1 = service.listPage({ limit: 25 });
      prisma.order.create
        .mockResolvedValueOnce(row("ord_131", "2026-11-29T00:00:01.000Z"))
        .mockResolvedValueOnce(row("ord_132", "2026-11-29T00:00:01.000Z"))
        .mockResolvedValueOnce(row("ord_133", "2026-11-29T00:00:02.000Z"));
      await service.create(input);
      await service.create(input);
      await service.create(input);
      const p2 = service.listPage({ cursor: p1.next!, limit: 25 });
      expect(p2.items.map((o) => o.orderId)).toEqual(idsDescending.slice(25));
      expect(
        service.listPage({ limit: 3 }).items.map((o) => o.orderId),
      ).toEqual(["ord_133", "ord_132", "ord_131"]);
    });

    it("returns orders strictly older than a cursor that is not in the cache", () => {
      // "ord_1155" sorts between ord_115 and ord_116.
      const page = service.listPage({
        cursor: { placedAt: T, orderId: "ord_1155" },
        limit: 25,
      });
      expect(page.items.map((o) => o.orderId)).toEqual(
        idsDescending.filter((id) => id <= "ord_115"),
      );
      expect(page.next).toBeNull();
    });

    it("keeps listAll sorted when a created order is older than the newest", async () => {
      prisma.order.create.mockResolvedValueOnce(
        row("ord_134", "2026-11-28T23:59:59.000Z"),
      );
      await service.create(input);
      const all = service.listAll().map((o) => o.orderId);
      expect(all[0]).toBe("ord_130");
      expect(all.at(-1)).toBe("ord_134");
    });
  });

  describe("listForAccount()", () => {
    it("asks Postgres for at most the 100 newest of the account's orders", async () => {
      await service.listForAccount({ username: "ana", email: "ana@x.test" });
      expect(prisma.order.findMany).toHaveBeenLastCalledWith({
        where: {
          OR: [{ ownerUsername: "ana" }, { ownerEmail: "ana@x.test" }],
        },
        include: { lines: true },
        orderBy: [{ placedAt: "desc" }, { orderId: "desc" }],
        take: 100,
      });
    });
  });

  describe("get()", () => {
    it("returns the order when found in cache", () => {
      expect(service.get("ord_demo").orderId).toBe("ord_demo");
    });

    it("throws NotFoundException for an unknown orderId", () => {
      expect(() => service.get("ord_unknown")).toThrow(NotFoundException);
    });

    it("is synchronous — does not return a Promise", () => {
      expect(service.get("ord_demo")).not.toBeInstanceOf(Promise);
    });

    it("finds an order created after boot", async () => {
      prisma.order.create.mockResolvedValue({
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        customerName: "After Boot",
      });
      await service.create({
        lines: [],
        total: { amountMinor: 0, currency: "EUR" },
      });

      expect(service.get("ord_001").customerName).toBe("After Boot");
    });
  });

  describe("listForSession()", () => {
    const LATTE_INPUT: CreateOrderInput = {
      lines: [],
      total: { amountMinor: 320, currency: "EUR" },
    };

    function row(orderId: string, sessionId: string | null, placedAt: string) {
      return {
        ...DB_ORDER,
        orderId,
        sessionId,
        placedAt: new Date(placedAt),
        updatedAt: new Date(placedAt),
      };
    }

    it("excludes orders without a session (seed ord_demo)", () => {
      expect(service.listForSession("sid_a")).toEqual([]);
    });

    it("returns only the caller's orders, newest first", async () => {
      prisma.order.create
        .mockResolvedValueOnce(row("ord_001", "sid_a", "2026-05-14T12:01:00Z"))
        .mockResolvedValueOnce(row("ord_002", "sid_b", "2026-05-14T12:02:00Z"))
        .mockResolvedValueOnce(row("ord_003", "sid_a", "2026-05-14T12:03:00Z"));
      await service.create({ ...LATTE_INPUT, sessionId: "sid_a" });
      await service.create({ ...LATTE_INPUT, sessionId: "sid_b" });
      await service.create({ ...LATTE_INPUT, sessionId: "sid_a" });

      const mine = service.listForSession("sid_a");
      expect(mine.map((o) => o.orderId)).toEqual(["ord_003", "ord_001"]);
      expect(mine[0]).not.toHaveProperty("sessionId");
      expect(mine[0].temperature).toMatch(/^(hot|cold)$/);
    });

    it("persists sessionId on create", async () => {
      prisma.order.create.mockResolvedValueOnce(
        row("ord_001", "sid_a", "2026-05-14T12:01:00Z"),
      );
      await service.create({ ...LATTE_INPUT, sessionId: "sid_a" });
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sessionId: "sid_a" }),
        }),
      );
    });

    it("warms the session index from the DB on boot", async () => {
      prisma.order.findMany.mockResolvedValue([
        DB_ORDER,
        row("ord_009", "sid_boot", "2026-05-14T12:09:00Z"),
      ]);
      const booted = await makeService(prisma);
      expect(booted.listForSession("sid_boot").map((o) => o.orderId)).toEqual([
        "ord_009",
      ]);
    });

    it("an idempotent replay from another session does not re-own the order", async () => {
      prisma.order.create.mockResolvedValueOnce({
        ...row("ord_001", "sid_a", "2026-05-14T12:01:00Z"),
        clientRequestId: "key-1",
      });
      await service.create({
        ...LATTE_INPUT,
        sessionId: "sid_a",
        clientRequestId: "key-1",
      });
      const replay = await service.create({
        ...LATTE_INPUT,
        sessionId: "sid_b",
        clientRequestId: "key-1",
      });
      expect(replay.orderId).toBe("ord_001");
      expect(service.listForSession("sid_b")).toEqual([]);
      expect(service.listForSession("sid_a").map((o) => o.orderId)).toEqual([
        "ord_001",
      ]);
    });
  });

  describe("create()", () => {
    const INPUT: CreateOrderInput = {
      customerName: "Test Customer",
      lines: [
        {
          productId: "prod_latte",
          name: "Latte",
          quantity: 1,
          unitPrice: { amountMinor: 320, currency: "EUR" },
          lineTotal: { amountMinor: 320, currency: "EUR" },
        },
      ],
      total: { amountMinor: 320, currency: "EUR" },
    };

    it("persists via prisma.order.create with nested lines", async () => {
      const newRow: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        customerName: "Test Customer",
        totalAmountMinor: 320,
      };
      prisma.order.create.mockResolvedValue(newRow);

      const order = await service.create(INPUT);
      expect(order.orderId).toBe("ord_001");
      expect(prisma.order.create).toHaveBeenCalledOnce();
      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: "ord_001",
            customerName: "Test Customer",
            sessionId: null,
            totalAmountMinor: 320,
            totalCurrency: "EUR",
            lines: {
              create: expect.any(Array),
            },
          }),
          include: { lines: true },
        }),
      );
    });

    it("appends the new order to the cache", async () => {
      const newRow: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        customerName: "Test Customer",
        totalAmountMinor: 320,
      };
      prisma.order.create.mockResolvedValue(newRow);

      await service.create(INPUT);
      const items = service.listAll();
      expect(items).toHaveLength(2);
      expect(items[1].orderId).toBe("ord_001");
      // Creating an order pushes a visualization snapshot for SSE subscribers.
      expect(domainEvents.emit).toHaveBeenCalledOnce();
    });

    it("increments nextOrderSeq for successive creates", async () => {
      const newRow1: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        customerName: "Test Customer",
      };
      const newRow2: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 3,
        orderId: "ord_002",
        customerName: "Another Customer",
      };
      prisma.order.create
        .mockResolvedValueOnce(newRow1)
        .mockResolvedValueOnce(newRow2);

      await service.create(INPUT);
      await service.create(INPUT);
      const items = service.listAll();
      expect(items.map((o) => o.orderId)).toContain("ord_001");
      expect(items.map((o) => o.orderId)).toContain("ord_002");
    });

    it("persists clientRequestId when supplied", async () => {
      const newRow: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        clientRequestId: "key-1",
      };
      prisma.order.create.mockResolvedValue(newRow);

      await service.create({ ...INPUT, clientRequestId: "key-1" });

      expect(prisma.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ clientRequestId: "key-1" }),
        }),
      );
    });

    it("replays from cache without touching the DB on a known key", async () => {
      // First call seeds the idempotency index.
      const firstRow: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        clientRequestId: "key-1",
      };
      prisma.order.create.mockResolvedValue(firstRow);
      const first = await service.create({
        ...INPUT,
        clientRequestId: "key-1",
      });

      // Reset call counters so we can assert the replay path is a pure short-circuit.
      prisma.order.create.mockClear();
      domainEvents.emit.mockClear();

      const replay = await service.create({
        ...INPUT,
        clientRequestId: "key-1",
      });

      expect(replay.orderId).toBe(first.orderId);
      expect(prisma.order.create).not.toHaveBeenCalled();
      expect(domainEvents.emit).not.toHaveBeenCalled();
    });

    it("recovers from a concurrent-retry race via the P2002 unique violation", async () => {
      // Both retries reached the insert; the other one won. We refetch and
      // return the winner.
      const winner: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        id: 2,
        orderId: "ord_001",
        clientRequestId: "key-race",
      };
      prisma.order.create.mockRejectedValue(
        Object.assign(new Error("Unique constraint failed"), {
          code: "P2002",
          meta: { target: ["clientRequestId"] },
        }),
      );
      prisma.order.findUnique.mockResolvedValue(winner);

      const replay = await service.create({
        ...INPUT,
        clientRequestId: "key-race",
      });

      expect(replay.orderId).toBe("ord_001");
      expect(prisma.order.findUnique).toHaveBeenCalledWith({
        where: { clientRequestId: "key-race" },
        include: { lines: true },
      });
      expect(service.get("ord_001").orderId).toBe("ord_001");
    });

    it("does not cache a race winner twice when it is already cached", async () => {
      // The winner is ord_demo, loaded at boot.
      prisma.order.create.mockRejectedValue(
        Object.assign(new Error("Unique constraint failed"), {
          code: "P2002",
          meta: { target: ["clientRequestId"] },
        }),
      );
      prisma.order.findUnique.mockResolvedValue({
        ...DB_ORDER,
        clientRequestId: "key-race",
      });

      const replay = await service.create({
        ...INPUT,
        clientRequestId: "key-race",
      });

      expect(replay.orderId).toBe("ord_demo");
      expect(service.listAll().map((o) => o.orderId)).toEqual(["ord_demo"]);
    });

    // A second BFF on the same database (a rolling deploy) can take ids this
    // instance still believes are free.
    describe("when another writer took the order id", () => {
      const taken = Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
        meta: { target: ["orderId"] },
      });
      const triedIds = () =>
        prisma.order.create.mock.calls.map(
          ([args]: [{ data: { orderId: string } }]) => args.data.orderId,
        );

      it("retries with the next id when the order id is taken", async () => {
        prisma.order.create
          .mockRejectedValueOnce(taken)
          .mockRejectedValueOnce(taken)
          .mockImplementation(({ data }: { data: { orderId: string } }) =>
            Promise.resolve({ ...DB_ORDER, id: 2, orderId: data.orderId }),
          );

        const order = await service.create(INPUT);

        expect(triedIds()).toEqual(["ord_001", "ord_002", "ord_003"]);
        expect(order.orderId).toBe("ord_003");
        expect(service.get("ord_003").orderId).toBe("ord_003");
        expect(domainEvents.emit).toHaveBeenCalledTimes(1);
      });

      it("gives up after 25 taken ids", async () => {
        prisma.order.create.mockRejectedValue(taken);

        await expect(service.create(INPUT)).rejects.toBe(taken);

        expect(prisma.order.create).toHaveBeenCalledTimes(25);
        expect(domainEvents.emit).not.toHaveBeenCalled();
      });

      it("does not retry other errors", async () => {
        const boom = new Error("boom");
        prisma.order.create.mockRejectedValue(boom);

        await expect(service.create(INPUT)).rejects.toBe(boom);

        expect(prisma.order.create).toHaveBeenCalledTimes(1);
      });
    });

    it("warms idempotencyIndex from DB on boot so cross-process replays hit the cache", async () => {
      const dbOrderWithKey: DbOrder & { lines: DbOrderLine[] } = {
        ...DB_ORDER,
        clientRequestId: "key-boot",
      };
      const freshPrisma = makePrisma();
      freshPrisma.order.findMany.mockResolvedValue([dbOrderWithKey]);
      const freshService = await makeService(freshPrisma);

      const replay = freshService.findByClientRequestId("key-boot");
      expect(replay?.orderId).toBe("ord_demo");
    });
  });

  describe("temperature", () => {
    afterEach(() => vi.useRealTimers());

    it("get() is hot within the default 5 minutes of placedAt", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-14T12:04:59.000Z"));
      const order = service.get("ord_demo");
      expect(order.temperature).toBe("hot");
      expect(order.coolsAt).toBe("2026-05-14T12:05:00.000Z");
    });

    it("listAll() is cold once the cool-down has passed", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-14T12:05:00.000Z"));
      expect(service.listAll()[0].temperature).toBe("cold");
    });
  });

  describe("getStatus()", () => {
    afterEach(() => vi.useRealTimers());

    it("reads Postgres directly, not the cache", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-14T12:01:00.000Z"));
      prisma.order.findUnique.mockResolvedValue({
        orderId: "ord_demo",
        placedAt: new Date("2026-05-14T12:00:00.000Z"),
      });
      const res = await service.getStatus("ord_demo");
      expect(prisma.order.findUnique).toHaveBeenCalledWith({
        where: { orderId: "ord_demo" },
        select: { orderId: true, placedAt: true },
      });
      expect(res).toEqual({
        orderId: "ord_demo",
        temperature: "hot",
        placedAt: "2026-05-14T12:00:00.000Z",
        coolsAt: "2026-05-14T12:05:00.000Z",
        checkedAt: "2026-05-14T12:01:00.000Z",
      });
    });

    it("throws NotFoundException when the row is missing", async () => {
      prisma.order.findUnique.mockResolvedValue(null);
      await expect(service.getStatus("ord_missing")).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("honours an injected cool-down", async () => {
      const module = await Test.createTestingModule({
        providers: [
          OrdersService,
          { provide: PrismaService, useValue: prisma },
          { provide: DomainEventsService, useValue: makeDomainEvents() },
          { provide: ORDER_COOL_DOWN_MS, useValue: 20_000 },
        ],
      }).compile();
      const fast = module.get(OrdersService);
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-14T12:00:20.000Z"));
      prisma.order.findUnique.mockResolvedValue({
        orderId: "ord_demo",
        placedAt: new Date("2026-05-14T12:00:00.000Z"),
      });
      const res = await fast.getStatus("ord_demo");
      expect(res.temperature).toBe("cold");
      expect(res.coolsAt).toBe("2026-05-14T12:00:20.000Z");
    });
  });
});

describe("order owner", () => {
  const BASE_INPUT: CreateOrderInput = {
    customerName: "Test Customer",
    lines: [
      {
        productId: "prod_latte",
        name: "Latte",
        quantity: 1,
        unitPrice: { amountMinor: 320, currency: "EUR" },
        lineTotal: { amountMinor: 320, currency: "EUR" },
      },
    ],
    total: { amountMinor: 320, currency: "EUR" },
  };
  const row = (over: Partial<DbOrder>): DbOrder & { lines: DbOrderLine[] } => ({
    ...DB_ORDER,
    ...over,
  });

  it("serializes owner from ownerUsername / ownerEmail / neither", async () => {
    const prisma = makePrisma();
    prisma.order.findMany.mockResolvedValue([
      row({
        orderId: "ord_001",
        ownerUsername: "ana",
        placedAt: new Date("2026-05-14T12:00:01Z"),
      }),
      row({
        orderId: "ord_002",
        ownerEmail: "cara@example.test",
        placedAt: new Date("2026-05-14T12:00:02Z"),
      }),
      row({ orderId: "ord_003", placedAt: new Date("2026-05-14T12:00:03Z") }),
    ]);
    const svc = await makeService(prisma);
    const owners = Object.fromEntries(
      svc.listAll().map((o) => [o.orderId, o.owner]),
    );
    expect(owners).toMatchObject({
      ord_001: { username: "ana" },
      ord_002: { email: "cara@example.test" },
      ord_003: null,
    });
  });

  it("create persists the owner columns", async () => {
    const prisma = makePrisma();
    prisma.order.create.mockImplementation(async ({ data }: any) =>
      row({
        orderId: data.orderId,
        ownerUsername: data.ownerUsername,
        ownerEmail: data.ownerEmail,
      }),
    );
    const svc = await makeService(prisma);
    const order = await svc.create({
      ...BASE_INPUT,
      ownerEmail: "cara@example.test",
    });
    const data = prisma.order.create.mock.calls[0]![0].data;
    expect(data.ownerUsername).toBeNull();
    expect(data.ownerEmail).toBe("cara@example.test");
    expect(order.owner).toEqual({ email: "cara@example.test" });
  });

  it("listForAccount queries Postgres by username OR email, newest first", async () => {
    const prisma = makePrisma();
    const svc = await makeService(prisma);
    prisma.order.findMany.mockResolvedValue([
      row({
        orderId: "ord_009",
        ownerEmail: "ana@example.test",
        placedAt: new Date(),
      }),
    ]);
    const items = await svc.listForAccount({
      username: "ana",
      email: "ana@example.test",
    });
    expect(prisma.order.findMany).toHaveBeenLastCalledWith({
      where: {
        OR: [{ ownerUsername: "ana" }, { ownerEmail: "ana@example.test" }],
      },
      include: { lines: true },
      orderBy: [{ placedAt: "desc" }, { orderId: "desc" }],
      take: 100,
    });
    expect(items[0]).toMatchObject({
      orderId: "ord_009",
      temperature: "hot",
      owner: { email: "ana@example.test" },
    });
  });
});
