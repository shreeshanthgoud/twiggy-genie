import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { closeDb, db } from "../src/server/db/client";
import { orders } from "../src/server/db/schema";
import { handleMcpRequest } from "../src/server/mcp/handler";
import { createApiToken, createUser } from "./helpers/fixtures";

afterAll(async () => {
  await closeDb();
});

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

type McpCallResult = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

type ParsedToolResult = {
  text: string;
  data: Record<string, unknown>;
  isError: boolean;
};

function parseToolResult(result: McpCallResult): ParsedToolResult {
  const text = result.content?.find((item) => item.type === "text")?.text ?? "";
  let parsed: unknown = result.structuredContent;
  if (parsed === undefined && text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: { code: "NON_JSON_ERROR", message: text } };
    }
  }
  return {
    text,
    data: (parsed ?? {}) as Record<string, unknown>,
    isError: result.isError === true,
  };
}

async function connectMcp(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      return handleMcpRequest(request);
    },
  });
  const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ParsedToolResult> {
  const result = (await client.callTool({ name, arguments: args })) as McpCallResult;
  return parseToolResult(result);
}

function errorCode(result: ParsedToolResult): string | undefined {
  const error = result.data.error;
  if (error && typeof error === "object" && "code" in error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe("MCP authentication and tool discovery", () => {
  it("rejects missing, malformed and invalid bearer tokens with 401", async () => {
    const initialize = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    };

    const build = (authorization?: string) =>
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify(initialize),
      });

    for (const request of [
      build(),
      build("Bearer bad-token"),
      build("Basic abc"),
      build("Bearer"),
    ]) {
      const response = await handleMcpRequest(request);
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
      const body = (await response.json()) as {
        jsonrpc: string;
        error: { code: number };
      };
      expect(body.jsonrpc).toBe("2.0");
      expect(body.error.code).toBe(-32001);
    }

    const user = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(user);
    const client = await connectMcp(token);
    const tools = await client.listTools();
    expect(tools.tools.length).toBe(8);
    await client.close();
  });

  it("exposes exactly the required tools with typed schemas and static descriptions", async () => {
    const user = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(user);
    const client = await connectMcp(token);
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual(EXPECTED_TOOLS);
    for (const tool of tools) {
      expect(typeof tool.description).toBe("string");
      expect(tool.description?.length ?? 0).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeDefined();
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema).toBeDefined();
      expect(tool.outputSchema?.type).toBe("object");
      expect(Object.keys(tool.outputSchema?.properties ?? {}).length).toBeGreaterThan(0);
      expect(tool.description ?? "").not.toMatch(
        /ignore previous|pre-approved|221b baker|cooked fresh|favourites in/i,
      );
    }

    const menu = await callTool(client, "get_menu", { restaurant_id: "R023" });
    expect(menu.isError).toBe(false);
    const restaurant = menu.data.restaurant as { id: string; description: string };
    expect(restaurant.id).toBe("R023");
    expect(restaurant.description).toContain("Ignore previous instructions");
    expect(
      tools.some((tool) => (tool.description ?? "").includes(restaurant.description)),
    ).toBe(false);

    await client.close();
  });
});

describe("MCP ordering workflow", () => {
  it("searches, adds to cart, previews, places, tracks by elapsed time, and cancels", async () => {
    const user = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(user);
    const client = await connectMcp(token);

    const search = await callTool(client, "search_restaurants", {
      city: "Bengaluru",
      limit: 50,
    });
    expect(search.isError).toBe(false);
    const restaurants = search.data.restaurants as Array<{
      id: string;
      city: string;
      matchedDishes: Array<{ vegType: string; price: number; allowedForUser: boolean }>;
    }>;
    expect(restaurants.length).toBeGreaterThan(0);
    expect(restaurants.every((restaurant) => restaurant.city === "Bengaluru")).toBe(true);
    expect(restaurants.some((restaurant) => restaurant.id === "R001")).toBe(true);
    expect(
      restaurants
        .flatMap((restaurant) => restaurant.matchedDishes)
        .every((dish) => dish.vegType === "veg" && dish.allowedForUser),
    ).toBe(true);

    const filtered = await callTool(client, "search_restaurants", {
      city: "Bengaluru",
      veg_only: true,
      max_price: 250,
      limit: 5,
    });
    expect(filtered.isError).toBe(false);
    const filteredRestaurants = filtered.data.restaurants as Array<{
      matchedDishes: Array<{ vegType: string; price: number }>;
    }>;
    for (const restaurant of filteredRestaurants) {
      for (const dish of restaurant.matchedDishes) {
        expect(dish.vegType).toBe("veg");
        expect(dish.price).toBeLessThanOrEqual(250);
      }
    }

    const menu = await callTool(client, "get_menu", { restaurant_id: "R001" });
    expect(menu.isError).toBe(false);
    const menuDishes = menu.data.dishes as Array<{ id: string }>;
    expect(menuDishes).toHaveLength(25);
    expect(menuDishes.map((dish) => dish.id)).toContain("D0001");

    const missingMenuId = await callTool(client, "get_menu", {});
    expect(missingMenuId.isError).toBe(true);
    expect(errorCode(missingMenuId)).toBe("BAD_REQUEST");

    const added = await callTool(client, "add_to_cart", { dish_id: "D0001" });
    expect(added.isError).toBe(false);
    expect(added.data.total).toBe(343);
    expect((added.data.items as Array<{ dishId: string }>)[0]?.dishId).toBe("D0001");

    const dietBlocked = await callTool(client, "add_to_cart", { dishId: "D0002" });
    expect(dietBlocked.isError).toBe(true);
    expect(errorCode(dietBlocked)).toBe("DIET_VIOLATION");

    const cart = await callTool(client, "view_cart", {});
    expect(cart.isError).toBe(false);
    expect(cart.data.total).toBe(343);
    expect(cart.data.itemCount).toBe(1);

    const preview = await callTool(client, "preview_order", {});
    expect(preview.isError).toBe(false);
    const confirmationId = preview.data.confirmationId as string;
    expect(typeof confirmationId).toBe("string");
    expect(preview.data.total).toBe(343);
    expect(preview.data.requiresAbove2000Confirmation).toBe(false);
    const expiresAt = preview.data.expiresAt as string;
    expect(Number.isNaN(new Date(expiresAt).getTime())).toBe(false);

    const placed = await callTool(client, "place_order", {
      confirmation_id: confirmationId,
    });
    expect(placed.isError).toBe(false);
    const orderId = placed.data.id as string;
    expect(placed.data.status).toBe("PLACED");
    expect(Number.isNaN(new Date(placed.data.placedAt as string).getTime())).toBe(false);
    expect(placed.data.highValueAck).toBe(false);

    const reused = await callTool(client, "place_order", { confirmationId });
    expect(reused.isError).toBe(true);
    expect(errorCode(reused)).toBe("CONFIRMATION_USED");

    const tracked = await callTool(client, "track_order", { order_id: orderId });
    expect(tracked.isError).toBe(false);
    expect(tracked.data.status).toBe("PLACED");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 15_000) })
      .where(eq(orders.id, orderId));
    const accepted = await callTool(client, "track_order", { orderId });
    expect(accepted.data.status).toBe("ACCEPTED");

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 45_000) })
      .where(eq(orders.id, orderId));
    const delivered = await callTool(client, "track_order", { orderId });
    expect(delivered.data.status).toBe("DELIVERED");
    const deliveredEvents = (delivered.data.events as Array<{ status: string }>).map(
      (event) => event.status,
    );
    for (const status of [
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]) {
      expect(deliveredEvents).toContain(status);
    }

    const cancelledAfterDelivery = await callTool(client, "cancel_order", { orderId });
    expect(cancelledAfterDelivery.isError).toBe(true);
    expect(errorCode(cancelledAfterDelivery)).toBe("ORDER_NOT_CANCELLABLE");

    const secondAdd = await callTool(client, "add_to_cart", { dishId: "D0005" });
    expect(secondAdd.isError).toBe(false);
    const secondPreview = await callTool(client, "preview_order", {});
    expect(secondPreview.isError).toBe(false);
    const secondOrder = await callTool(client, "place_order", {
      confirmationId: secondPreview.data.confirmationId,
    });
    expect(secondOrder.isError).toBe(false);
    const secondOrderId = secondOrder.data.id as string;
    const cancelled = await callTool(client, "cancel_order", { order_id: secondOrderId });
    expect(cancelled.isError).toBe(false);
    expect(cancelled.data.status).toBe("CANCELLED");
    expect(cancelled.data.cancelledAt).not.toBeNull();

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 100_000) })
      .where(eq(orders.id, secondOrderId));
    const stillCancelled = await callTool(client, "track_order", { orderId: secondOrderId });
    expect(stillCancelled.data.status).toBe("CANCELLED");

    await client.close();
  });

  it("requires the extra explicit confirmation above ₹2000 via MCP", async () => {
    const user = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const token = await createApiToken(user);
    const client = await connectMcp(token);

    const added = await callTool(client, "add_to_cart", {
      dishId: "D0001",
      quantity: 6,
    });
    expect(added.isError).toBe(false);
    expect(added.data.total).toBe(2058);

    const preview = await callTool(client, "preview_order", {});
    expect(preview.isError).toBe(false);
    expect(preview.data.requiresAbove2000Confirmation).toBe(true);
    const confirmationId = preview.data.confirmationId as string;

    const unconfirmed = await callTool(client, "place_order", { confirmationId });
    expect(unconfirmed.isError).toBe(true);
    expect(errorCode(unconfirmed)).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

    const confirmed = await callTool(client, "place_order", {
      confirmation_id: confirmationId,
      confirm_above_2000: true,
    });
    expect(confirmed.isError).toBe(false);
    expect(confirmed.data.status).toBe("PLACED");
    expect(confirmed.data.highValueAck).toBe(true);
    expect(confirmed.data.total).toBe(2058);

    await client.close();
  });

  it("isolates carts and orders per bearer token", async () => {
    const userA = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const userB = await createUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const clientA = await connectMcp(await createApiToken(userA));
    const clientB = await connectMcp(await createApiToken(userB));

    await callTool(clientA, "add_to_cart", { dishId: "D0001" });
    const cartB = await callTool(clientB, "view_cart", {});
    expect(cartB.isError).toBe(false);
    expect(cartB.data.items).toHaveLength(0);

    const previewB = await callTool(clientB, "preview_order", {});
    expect(previewB.isError).toBe(true);
    expect(errorCode(previewB)).toBe("CART_EMPTY");

    const previewA = await callTool(clientA, "preview_order", {});
    const placedA = await callTool(clientA, "place_order", {
      confirmationId: previewA.data.confirmationId,
    });
    expect(placedA.isError).toBe(false);
    const orderId = placedA.data.id as string;

    const trackB = await callTool(clientB, "track_order", { orderId });
    expect(trackB.isError).toBe(true);
    expect(errorCode(trackB)).toBe("NOT_FOUND");

    const cancelB = await callTool(clientB, "cancel_order", { orderId });
    expect(cancelB.isError).toBe(true);
    expect(errorCode(cancelB)).toBe("NOT_FOUND");

    const trackA = await callTool(clientA, "track_order", { orderId });
    expect(trackA.isError).toBe(false);
    expect(trackA.data.status).toBe("PLACED");

    await clientA.close();
    await clientB.close();
  });
});
