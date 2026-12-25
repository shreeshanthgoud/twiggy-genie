import {
  callTool,
  type ToolContext,
  type ToolName,
  type ToolResult,
} from "../mcp/tools";
import type { CartView } from "../services/cartService";
import type {
  AgentEvent,
  AgentOrder,
  AgentToolTrace,
  AgentUsage,
} from "./types";

const MAX_QUANTITY = 99;

export class TurnRuntime {
  readonly traces: AgentToolTrace[] = [];
  cart: CartView | null = null;
  order: AgentOrder | null = null;
  usage: AgentUsage | undefined;

  constructor(
    readonly context: ToolContext,
    private readonly emit?: (event: AgentEvent) => void,
  ) {}

  notify(event: AgentEvent): void {
    this.emit?.(event);
  }

  addUsage(usage: AgentUsage): void {
    if (!this.usage) {
      this.usage = { ...usage };
      return;
    }
    this.usage.promptTokens += usage.promptTokens;
    this.usage.completionTokens += usage.completionTokens;
    this.usage.costUsd += usage.costUsd;
  }

  recordBlocked(
    name: ToolName,
    args: Record<string, unknown>,
    code: string,
    message: string,
  ): void {
    this.notify({ type: "tool_call", name, args });
    this.notify({
      type: "tool_result",
      name,
      ok: false,
      error: { code, message },
    });
    this.traces.push({
      name,
      args,
      ok: false,
      errorCode: code,
      errorMessage: message,
    });
  }

  async call(
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<ToolResult> {
    this.notify({ type: "tool_call", name, args });
    const result = await callTool(this.context, name, args);
    const trace: AgentToolTrace = { name, args, ok: result.ok };
    if (result.ok) {
      if (name === "view_cart" || name === "add_to_cart") {
        this.cart = result.data as unknown as CartView;
        const cart = this.cart;
        this.notify({ type: "cart", cart });
      }
      if (name === "preview_order" || name === "place_order") {
        trace.data = result.data;
      }
      if (name === "place_order") {
        this.order = result.data as unknown as AgentOrder;
        this.notify({ type: "order", order: result.data });
      }
      this.notify({ type: "tool_result", name, ok: true });
    } else {
      trace.errorCode = result.error.code;
      trace.errorMessage = result.error.message;
      this.notify({
        type: "tool_result",
        name,
        ok: false,
        error: { code: result.error.code, message: result.error.message },
      });
    }
    this.traces.push(trace);
    return result;
  }

  async ensureCart(): Promise<CartView> {
    const existing = this.cart;
    if (existing) return existing;
    const result = await this.call("view_cart");
    if (!result.ok) {
      return {
        cartId: null,
        userId: this.context.userId,
        restaurant: null,
        restaurantOpen: null,
        items: [],
        itemCount: 0,
        subtotal: 0,
        total: 0,
        requiresAbove2000Confirmation: false,
        guardrailsOk: true,
        version: 0,
      };
    }
    return this.cart ?? {
      cartId: null,
      userId: this.context.userId,
      restaurant: null,
      restaurantOpen: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      total: 0,
      requiresAbove2000Confirmation: false,
      guardrailsOk: true,
      version: 0,
    };
  }

  get itemCount(): number {
    return this.cart?.itemCount ?? 0;
  }
}

export function money(value: number): string {
  return `₹${value}`;
}

export function clampQuantity(quantity: number): number {
  return Math.max(0, Math.min(MAX_QUANTITY, quantity));
}

export function describeCart(cart: CartView): string {
  if (!cart.restaurant || cart.items.length === 0) {
    return "Your cart is empty.";
  }
  const lines = cart.items.map(
    (item) =>
      `- ${item.quantity} × ${item.name} (${money(item.lineTotal)})`,
  );
  return [
    `Cart from ${cart.restaurant.name}:`,
    ...lines,
    `Total: ${money(cart.total)}`,
  ].join("\n");
}

export function previewSummary(preview: Record<string, unknown>): string {
  const restaurant = preview.restaurant as { name?: string } | undefined;
  const items = (preview.items as Array<{
    quantity: number;
    name: string;
    lineTotal: number;
  }>) ?? [];
  const lines = items.map(
    (item) => `- ${item.quantity} × ${item.name} (${money(item.lineTotal)})`,
  );
  return [
    `Order preview from ${restaurant?.name ?? "restaurant"}:`,
    ...lines,
    `Total: ${money(Number(preview.total ?? 0))}`,
    `ETA: about ${Number(preview.etaMinutes ?? 0)} minutes`,
  ].join("\n");
}
