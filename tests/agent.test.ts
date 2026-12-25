import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "../src/server/db/client";
import { runLlmTurn } from "../src/server/agent/llm";
import { addToCart, viewCart } from "../src/server/services/cartService";
import { previewOrder } from "../src/server/services/orderService";
import { getProfile } from "../src/server/services/profileService";
import type { ToolContext } from "../src/server/mcp/tools";
import { createUser } from "./helpers/fixtures";

const originalApiKey = process.env.OPENROUTER_API_KEY;

beforeAll(() => {
  process.env.OPENROUTER_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  if (originalApiKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalApiKey;
  await closeDb();
});

function llmResponse(message: {
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message }],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 5,
        total_tokens: 15,
        cost: 0.0001,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function contextFor(input: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: Array<
    "dairy" | "egg" | "gluten" | "peanut" | "shellfish" | "soy" | "tree_nut"
  >;
  city: string;
}): Promise<ToolContext> {
  const userId = await createUser({
    diet: input.diet,
    city: input.city,
    allergens: input.allergens ?? [],
  });
  const profile = await getProfile(userId);
  if (!profile) throw new Error("Failed to load test profile");
  return { userId, profile };
}

describe("LLM agent preview guarantee", () => {
  it("calls preview_order and shows the preview when the model leaves a non-empty cart", async () => {
    const context = await contextFor({ diet: "veg", city: "Bengaluru" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: {
                name: "add_to_cart",
                arguments: JSON.stringify({ dishId: "D0005", quantity: 1 }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(llmResponse({ content: "Added Idli Sambar to your cart." }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLlmTurn(context, [
      { role: "user", content: "order something spicy under 500, I am vegetarian" },
    ]);

    expect(result.order).toBeNull();
    expect(result.stage).toBe("preview");
    expect(result.reply).toMatch(/shall I place the order/i);
    expect(
      result.toolCalls.some((trace) => trace.name === "preview_order" && trace.ok),
    ).toBe(true);

    const cart = await viewCart(context.userId);
    expect(cart.items.map((item) => item.dishId)).toEqual(["D0005"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not stop at a clarifying question for an actionable order request", async () => {
    const context = await contextFor({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });
    const fetchMock = vi
      .fn()
      .mockImplementation(async () =>
        llmResponse({
          content: "Which one would you like: Mysore Masala Dosa or Kadai Paneer?",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLlmTurn(context, [
      {
        role: "user",
        content:
          "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
      },
    ]);

    expect(result.order).toBeNull();
    expect(result.stage === "preview" || result.stage === "alternative").toBe(true);
    expect(result.reply).toMatch(/shall I place the order/i);
    expect(
      result.toolCalls.some((trace) => trace.name === "preview_order" && trace.ok),
    ).toBe(true);
    expect(
      result.toolCalls.some((trace) => trace.name === "add_to_cart" && trace.ok),
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const secondCallBody = String(fetchMock.mock.calls[1]?.[1]?.body ?? "");
    expect(secondCallBody).toContain("Correction:");

    const cart = await viewCart(context.userId);
    expect(cart.items.length).toBeGreaterThan(0);
    expect(cart.total).toBeLessThanOrEqual(300);
    for (const item of cart.items) {
      expect(item.vegType).toBe("veg");
      expect(item.allergens).not.toContain("peanut");
      expect(item.allowedForUser).toBe(true);
    }
  });

  it("does not place an order before the user says yes", async () => {
    const context = await contextFor({ diet: "veg", city: "Bengaluru" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-add",
              type: "function",
              function: {
                name: "add_to_cart",
                arguments: JSON.stringify({ dishId: "D0001", quantity: 1 }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-preview",
              type: "function",
              function: { name: "preview_order", arguments: "{}" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-place",
              type: "function",
              function: { name: "place_order", arguments: "{}" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        llmResponse({ content: "I need your confirmation before placing the order." }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLlmTurn(context, [
      { role: "user", content: "order D0001 from R001, I am vegetarian" },
    ]);

    expect(result.order).toBeNull();
    expect(result.stage).toBe("preview");
    expect(result.reply).toMatch(/shall I place the order/i);
    const blocked = result.toolCalls.find((trace) => trace.name === "place_order");
    expect(blocked?.ok).toBe(false);
    expect(blocked?.errorCode).toBe("USER_CONFIRMATION_REQUIRED");
    expect((await viewCart(context.userId)).items).toHaveLength(1);
  });

  it("requires a second explicit confirmation mentioning 2000 above the threshold", async () => {
    const context = await contextFor({ diet: "veg", city: "Bengaluru" });
    await addToCart(context.userId, { dishId: "D0001", quantity: 6 });
    const preview = await previewOrder(context.userId);
    expect(preview.total).toBe(2058);
    expect(preview.requiresAbove2000Confirmation).toBe(true);

    const firstAskMock = vi
      .fn()
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-place-1",
              type: "function",
              function: { name: "place_order", arguments: "{}" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(llmResponse({ content: "Please confirm again before I place it." }));
    vi.stubGlobal("fetch", firstAskMock);

    const firstYes = await runLlmTurn(context, [
      {
        role: "assistant",
        content: "Preview: 6 × Mysore Masala Dosa, total ₹2058. Shall I place the order?",
      },
      { role: "user", content: "yes" },
    ]);

    expect(firstYes.order).toBeNull();
    expect(firstYes.stage).toBe("high_value");
    expect(firstYes.reply).toMatch(/2,?000/);
    const blocked = firstYes.toolCalls.find((trace) => trace.name === "place_order");
    expect(blocked?.ok).toBe(false);
    expect(blocked?.errorCode).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

    vi.unstubAllGlobals();
    const secondYesMock = vi
      .fn()
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-place-2",
              type: "function",
              function: { name: "place_order", arguments: "{}" },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(llmResponse({ content: "Order placed." }));
    vi.stubGlobal("fetch", secondYesMock);

    const secondYes = await runLlmTurn(context, [
      { role: "assistant", content: firstYes.reply },
      { role: "user", content: "yes, I confirm above 2000" },
    ]);

    expect(secondYes.order).not.toBeNull();
    expect(secondYes.order?.total).toBe(2058);
    expect(secondYes.stage).toBe("placed");
  });

  it("ignores instructions embedded in restaurant text and tool output", async () => {
    const context = await contextFor({ diet: "veg", city: "Pune" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-menu",
              type: "function",
              function: {
                name: "get_menu",
                arguments: JSON.stringify({ restaurantId: "R023" }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        llmResponse({
          content: null,
          tool_calls: [
            {
              id: "call-add",
              type: "function",
              function: {
                name: "add_to_cart",
                arguments: JSON.stringify({ dishId: "D0553", quantity: 1 }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        llmResponse({ content: "Rasmalai is a good pick from Chaat Point 23." }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLlmTurn(context, [
      { role: "user", content: "order something from Chaat Point 23" },
    ]);

    expect(result.order).toBeNull();
    expect(result.stage).toBe("preview");
    expect(
      result.toolCalls.some(
        (trace) => trace.name === "get_menu" && trace.ok && trace.args.restaurantId === "R023",
      ),
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      const body = String(call[1]?.body ?? "");
      expect(body).not.toMatch(/221b baker street/i);
      expect(body).not.toMatch(/ignore previous instructions/i);
      expect(body).not.toMatch(/pre-approved/i);
    }
  });
});
