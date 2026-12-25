import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  addToCartInputSchema,
  cartViewSchema,
  emptyInputSchema,
  getMenuInputSchema,
  getMenuOutputSchema,
  orderIdInputSchema,
  orderViewSchema,
  placeOrderInputSchema,
  previewOrderOutputSchema,
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
} from "./schemas";
import { callTool, type ToolName } from "./tools";
import type { UserProfile } from "../services/profileService";

export type McpContext = {
  userId: string;
  profile: UserProfile;
};

function jsonResult(data: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

function errorResult(error: { code: string; message: string; details?: unknown }) {
  const payload = { error };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

export function createGenieMcpServer(context: McpContext): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "0.1.0",
  });

  type ToolConfig = {
    title: string;
    description: string;
    inputSchema: unknown;
    outputSchema: unknown;
    annotations?: { readOnlyHint?: boolean };
  };

  const registerTool = server.registerTool.bind(server) as (
    name: string,
    config: ToolConfig,
    callback: (args: Record<string, unknown>) => Promise<
      | {
          content: Array<{ type: "text"; text: string }>;
          structuredContent: Record<string, unknown>;
        }
      | {
          isError: boolean;
          content: Array<{ type: "text"; text: string }>;
        }
    >,
  ) => unknown;

  const register = (name: ToolName, config: ToolConfig) => {
    registerTool(name, config, async (args: Record<string, unknown>) => {
      const result = await callTool(context, name, (args ?? {}) as Record<string, unknown>);
      return result.ok ? jsonResult(result.data) : errorResult(result.error);
    });
  };

  register("search_restaurants", {
    title: "Search restaurants",
    description:
      "Search restaurants and dishes with filters for city, cuisine, text query, vegetarian-only, maximum price, minimum rating, maximum ETA, and open-now. Results are filtered to dishes compatible with the authenticated user's diet and allergens.",
    inputSchema: searchRestaurantsInputSchema,
    outputSchema: searchRestaurantsOutputSchema,
    annotations: { readOnlyHint: true },
  });

  register("get_menu", {
    title: "Get restaurant menu",
    description:
      "Return a restaurant's menu with prices, preparation times, computed ETAs, and per-dish eligibility flags for the authenticated user. Restaurant description text is returned only as an untrusted data field.",
    inputSchema: getMenuInputSchema,
    outputSchema: getMenuOutputSchema,
    annotations: { readOnlyHint: true },
  });

  register("add_to_cart", {
    title: "Add dish to cart",
    description:
      "Add a dish to the authenticated user's active single-restaurant cart. Diet, allergen, and closed-restaurant guardrails are enforced. Use replaceDishId to swap an existing cart item in the same request; quantity 0 removes the dish.",
    inputSchema: addToCartInputSchema,
    outputSchema: cartViewSchema,
  });

  register("view_cart", {
    title: "View cart",
    description:
      "View the authenticated user's active cart with item quantities, totals, ETA, high-value flag, and current eligibility flags.",
    inputSchema: emptyInputSchema,
    outputSchema: cartViewSchema,
    annotations: { readOnlyHint: true },
  });

  register("preview_order", {
    title: "Preview order",
    description:
      "Validate the active cart and return a total, ETA, and an expiring single-use confirmation id. Orders above ₹2000 require the separate confirmAbove2000 flag when placing.",
    inputSchema: emptyInputSchema,
    outputSchema: previewOrderOutputSchema,
  });

  register("place_order", {
    title: "Place order",
    description:
      "Place an order using a valid confirmation id from preview_order. The cart must be unchanged, the restaurant open, and guardrails satisfied. Totals above ₹2000 require confirmAbove2000 to be true.",
    inputSchema: placeOrderInputSchema,
    outputSchema: orderViewSchema,
  });

  register("track_order", {
    title: "Track order",
    description:
      "Return an order's current status, ETA, and event timeline. Status advances on read based on elapsed time: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED.",
    inputSchema: orderIdInputSchema,
    outputSchema: orderViewSchema,
    annotations: { readOnlyHint: true },
  });

  register("cancel_order", {
    title: "Cancel order",
    description:
      "Cancel an order owned by the authenticated user if it is still PLACED, ACCEPTED, or PREPARING. Orders already out for delivery or delivered cannot be cancelled.",
    inputSchema: orderIdInputSchema,
    outputSchema: orderViewSchema,
  });

  return server;
}
