import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { SessionService } from "../../core/session/session.service";
import {
  decodeOrderCursor,
  encodeOrderCursor,
  type OrderKey,
} from "./order-cursor";
import { OrdersService } from "./orders.service";
import { toPublicOrder } from "./public-owner";
import type {
  Order,
  OrderStatusResponse,
  OrdersResponse,
} from "./orders.types";

export const ORDERS_PAGE_DEFAULT = 25;
export const ORDERS_PAGE_MAX = 100;

@Controller("orders")
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly session: SessionService,
  ) {}

  // No owner → one page of every order, newest first; `cursor` and `limit`
  // page it. owner=session → the caller's orders, unpaged, minting the `sid`
  // cookie for a fresh browser (which then owns nothing yet). Any other owner,
  // including empty or repeated, and paging params with owner, are a 400.
  @Get()
  list(
    @Query("owner") owner: string | string[] | undefined,
    @Query("cursor") cursor: string | string[] | undefined,
    @Query("limit") limit: string | string[] | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): OrdersResponse {
    if (owner === undefined) {
      const page = this.orders.listPage({
        ...(cursor === undefined ? {} : { cursor: parseCursor(cursor) }),
        limit: parseLimit(limit),
      });
      return {
        items: page.items.map(toPublicOrder),
        nextCursor: page.next ? encodeOrderCursor(page.next) : null,
      };
    }
    if (owner === "session") {
      if (cursor !== undefined || limit !== undefined) {
        throw new BadRequestException(
          "cursor and limit apply only without owner",
        );
      }
      const sessionId = this.session.resolveSessionId(req, res);
      return {
        items: this.orders.listForSession(sessionId),
        nextCursor: null,
      };
    }
    throw new BadRequestException('owner must be "session" when present');
  }

  @Get(":id")
  get(@Param("id") id: string): Order {
    return toPublicOrder(this.orders.get(id));
  }

  // Reads Postgres directly; temperature is derived from placedAt.
  @Get(":id/status")
  status(@Param("id") id: string): Promise<OrderStatusResponse> {
    return this.orders.getStatus(id);
  }
}

function parseLimit(limit: string | string[] | undefined): number {
  if (limit === undefined) return ORDERS_PAGE_DEFAULT;
  const n =
    typeof limit === "string" && /^\d+$/.test(limit) ? Number(limit) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > ORDERS_PAGE_MAX) {
    throw new BadRequestException(
      `limit must be an integer from 1 to ${ORDERS_PAGE_MAX}`,
    );
  }
  return n;
}

function parseCursor(cursor: string | string[]): OrderKey {
  const key = typeof cursor === "string" ? decodeOrderCursor(cursor) : null;
  if (!key) throw new BadRequestException("cursor is malformed");
  return key;
}
