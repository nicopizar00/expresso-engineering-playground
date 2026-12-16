import "reflect-metadata";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { SessionService } from "../../core/session/session.service";
import { encodeOrderCursor } from "./order-cursor";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import type { Order } from "./orders.types";

const DEMO_ORDER: Order = {
  orderId: "ord_demo",
  customerName: "Demo Customer",
  owner: null,
  lines: [
    {
      productId: "prod_espresso",
      name: "Espresso",
      quantity: 2,
      unitPrice: { amountMinor: 180, currency: "EUR" },
      lineTotal: { amountMinor: 360, currency: "EUR" },
    },
  ],
  total: { amountMinor: 360, currency: "EUR" },
  placedAt: "2026-05-14T12:00:00.000Z",
  updatedAt: "2026-05-14T12:00:00.000Z",
  temperature: "hot",
  coolsAt: "2026-05-14T12:05:00.000Z",
};

function makeController(
  overrides: Partial<typeof OrdersService.prototype> = {},
  sessionId = "sid_test",
) {
  const svc = {
    listAll: vi.fn().mockReturnValue([DEMO_ORDER]),
    listPage: vi.fn().mockReturnValue({ items: [DEMO_ORDER], next: null }),
    listForSession: vi.fn().mockReturnValue([]),
    get: vi.fn().mockImplementation((id: string) => {
      if (id === "ord_demo") return DEMO_ORDER;
      throw new NotFoundException(`order ${id} not found`);
    }),
    ...overrides,
  };
  const session = { resolveSessionId: vi.fn().mockReturnValue(sessionId) };
  return {
    controller: new OrdersController(
      svc as unknown as OrdersService,
      session as unknown as SessionService,
    ),
    svc,
    session,
  };
}

const EMAIL_ORDER: Order = {
  ...DEMO_ORDER,
  orderId: "ord_email",
  owner: { email: "cara@example.test" },
};

describe("OrdersController", () => {
  describe("GET /orders", () => {
    const req = {} as Request;
    const res = {} as Response;
    const KEY = { placedAt: DEMO_ORDER.placedAt, orderId: "ord_demo" };

    it("without owner returns the first page of 25 and never touches the session", () => {
      const { controller, svc, session } = makeController();
      const result = controller.list(undefined, undefined, undefined, req, res);
      expect(svc.listPage).toHaveBeenCalledWith({ limit: 25 });
      expect(result).toEqual({ items: [DEMO_ORDER], nextCursor: null });
      expect(session.resolveSessionId).not.toHaveBeenCalled();
    });

    it("encodes the next key as an opaque cursor", () => {
      const { controller } = makeController({
        listPage: vi.fn().mockReturnValue({ items: [DEMO_ORDER], next: KEY }),
      });
      expect(
        controller.list(undefined, undefined, undefined, req, res).nextCursor,
      ).toBe(encodeOrderCursor(KEY));
    });

    it("passes a decoded cursor and a limit through", () => {
      const { controller, svc } = makeController();
      controller.list(undefined, encodeOrderCursor(KEY), "10", req, res);
      expect(svc.listPage).toHaveBeenCalledWith({ cursor: KEY, limit: 10 });
    });

    it("returns an empty page when no orders exist", () => {
      const { controller } = makeController({
        listPage: vi.fn().mockReturnValue({ items: [], next: null }),
      });
      expect(
        controller.list(undefined, undefined, undefined, req, res),
      ).toEqual({ items: [], nextCursor: null });
    });

    it.each([
      ["zero", "0"],
      ["above the maximum", "101"],
      ["not a number", "abc"],
      ["a fraction", "2.5"],
      ["repeated", ["1", "2"]],
    ] as const)("limit %s → 400", (_label, limit) => {
      const { controller, svc } = makeController();
      expect(() =>
        controller.list(
          undefined,
          undefined,
          limit as string | string[],
          req,
          res,
        ),
      ).toThrow(BadRequestException);
      expect(svc.listPage).not.toHaveBeenCalled();
    });

    it.each([
      ["malformed", "not-a-cursor"],
      ["repeated", [encodeOrderCursor(KEY), encodeOrderCursor(KEY)]],
    ] as const)("cursor %s → 400", (_label, cursor) => {
      const { controller, svc } = makeController();
      expect(() =>
        controller.list(
          undefined,
          cursor as string | string[],
          undefined,
          req,
          res,
        ),
      ).toThrow(BadRequestException);
      expect(svc.listPage).not.toHaveBeenCalled();
    });

    it("owner=session resolves the session and lists only its orders, unpaged", () => {
      const { controller, svc, session } = makeController({
        listForSession: vi.fn().mockReturnValue([DEMO_ORDER]),
      });
      const result = controller.list("session", undefined, undefined, req, res);
      expect(session.resolveSessionId).toHaveBeenCalledWith(req, res);
      expect(svc.listForSession).toHaveBeenCalledWith("sid_test");
      expect(svc.listPage).not.toHaveBeenCalled();
      expect(result).toEqual({ items: [DEMO_ORDER], nextCursor: null });
    });

    it("without owner masks a recipient's email", () => {
      const { controller } = makeController({
        listPage: vi.fn().mockReturnValue({ items: [EMAIL_ORDER], next: null }),
      });
      const { items } = controller.list(
        undefined,
        undefined,
        undefined,
        req,
        res,
      );
      expect(items.map((o) => o.owner)).toEqual([{ email: "c***@***" }]);
    });

    it("owner=session keeps the email the caller typed", () => {
      const { controller } = makeController({
        listForSession: vi.fn().mockReturnValue([EMAIL_ORDER]),
      });
      const { items } = controller.list(
        "session",
        undefined,
        undefined,
        req,
        res,
      );
      expect(items.map((o) => o.owner)).toEqual([
        { email: "cara@example.test" },
      ]);
    });

    it("owner=session returns an empty envelope for a fresh session", () => {
      const { controller } = makeController({}, "sid_brand_new");
      expect(
        controller.list("session", undefined, undefined, req, res),
      ).toEqual({ items: [], nextCursor: null });
    });

    it.each([
      ["a cursor", encodeOrderCursor(KEY), undefined],
      ["a limit", undefined, "10"],
    ] as const)("owner=session with %s → 400", (_label, cursor, limit) => {
      const { controller, session } = makeController();
      expect(() => controller.list("session", cursor, limit, req, res)).toThrow(
        BadRequestException,
      );
      expect(session.resolveSessionId).not.toHaveBeenCalled();
    });

    it.each([
      ["unknown value", "bogus"],
      ["empty value", ""],
      ["repeated param", ["session", "session"]],
    ] as const)("owner %s → 400", (_label, owner) => {
      const { controller, svc, session } = makeController();
      expect(() =>
        controller.list(
          owner as string | string[],
          undefined,
          undefined,
          req,
          res,
        ),
      ).toThrow(BadRequestException);
      expect(svc.listPage).not.toHaveBeenCalled();
      expect(session.resolveSessionId).not.toHaveBeenCalled();
    });

    it("has no mine handler", () => {
      expect(
        Object.getOwnPropertyNames(OrdersController.prototype),
      ).not.toContain("mine");
    });
  });

  describe("GET /orders/:id", () => {
    it("returns the order when found", () => {
      const { controller } = makeController();
      expect(controller.get("ord_demo").orderId).toBe("ord_demo");
    });

    it("masks a recipient's email", () => {
      const { controller } = makeController({
        get: vi.fn().mockReturnValue(EMAIL_ORDER),
      });
      expect(controller.get("ord_email").owner).toEqual({ email: "c***@***" });
    });

    it("throws NotFoundException for unknown id", () => {
      const { controller } = makeController();
      expect(() => controller.get("ord_nope")).toThrow(NotFoundException);
    });
  });

  describe("GET /orders/:id/status", () => {
    it("delegates to OrdersService.getStatus()", async () => {
      const status = {
        orderId: "ord_demo",
        temperature: "hot",
        placedAt: "2026-05-14T12:00:00.000Z",
        coolsAt: "2026-05-14T12:05:00.000Z",
        checkedAt: "2026-05-14T12:01:00.000Z",
      };
      const { controller, svc } = makeController({
        getStatus: vi.fn().mockResolvedValue(status),
      });
      await expect(controller.status("ord_demo")).resolves.toEqual(status);
      expect(svc.getStatus).toHaveBeenCalledWith("ord_demo");
    });
  });
});
