"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AccountView,
  type CartView,
  apiError,
  apiFetch,
  getToken,
  setToken,
} from "@/lib/clientApi";

type TraceStatus = "running" | "ok" | "error";

type UiTrace = {
  name: string;
  args?: Record<string, unknown>;
  status: TraceStatus;
  error?: string;
};

type UiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  traces?: UiTrace[];
  streaming?: boolean;
};

type AgentEvent =
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | {
      type: "tool_result";
      name: string;
      ok: boolean;
      error?: { code: string; message: string };
    }
  | { type: "cart"; cart: CartView }
  | { type: "order"; order: Record<string, unknown> }
  | { type: "message"; content: string }
  | {
      type: "done";
      stage: string;
      mode: "llm" | "rules";
      toolCalls: number;
    }
  | { type: "error"; message: string };

const CART_REFRESH_TOOLS = new Set([
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "cancel_order",
]);

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `msg-${Date.now()}-${idCounter}`;
}

function summarizeArgs(args?: Record<string, unknown>): string {
  if (!args || Object.keys(args).length === 0) return "";
  const text = JSON.stringify(args);
  return text.length > 140 ? `${text.slice(0, 137)}…` : text;
}

function formatRupees(value: number): string {
  return `₹${value}`;
}

export default function GenieApp() {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<AccountView | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastStage, setLastStage] = useState<string | null>(null);
  const [lastMode, setLastMode] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<Record<string, unknown> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const refreshCart = useCallback(async () => {
    try {
      const response = await apiFetch("/api/cart");
      if (!response.ok) {
        if (response.status === 401) setToken(null);
        return;
      }
      setCart((await response.json()) as CartView);
      setCartError(null);
    } catch {
      // Keep the previous cart if refresh fails transiently.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getToken()) {
        setReady(true);
        return;
      }
      try {
        const response = await apiFetch("/api/profile");
        if (!response.ok) {
          if (response.status === 401) setToken(null);
          if (!cancelled) setReady(true);
          return;
        }
        const body = (await response.json()) as { user: AccountView };
        if (cancelled) return;
        setAccount(body.user);
        await refreshCart();
      } catch {
        if (!cancelled) setError("Network error while loading your account.");
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshCart]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function logout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Local logout still proceeds if the network call fails.
    }
    setToken(null);
    setAccount(null);
    setMessages([]);
    setCart(null);
    setLastOrder(null);
    setLastStage(null);
    setError(null);
  }

  async function updateCartItem(dishId: string, quantity: number) {
    setCartError(null);
    try {
      if (quantity <= 0) {
        const response = await apiFetch(
          `/api/cart/items/${encodeURIComponent(dishId)}`,
          { method: "DELETE" },
        );
        if (!response.ok) {
          setCartError(await apiError(response));
          return;
        }
      } else {
        const response = await apiFetch(
          `/api/cart/items/${encodeURIComponent(dishId)}`,
          { method: "PATCH", body: JSON.stringify({ quantity }) },
        );
        if (!response.ok) {
          setCartError(await apiError(response));
          return;
        }
      }
      await refreshCart();
    } catch {
      setCartError("Network error while updating the cart.");
    }
  }

  async function clearCart() {
    setCartError(null);
    try {
      const response = await apiFetch("/api/cart", { method: "DELETE" });
      if (!response.ok) {
        setCartError(await apiError(response));
        return;
      }
      await refreshCart();
    } catch {
      setCartError("Network error while clearing the cart.");
    }
  }

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || sending) return;
    setError(null);
    setLastStage(null);
    setLastMode(null);
    setSending(true);

    const priorHistory = messages
      .filter((message) => !message.streaming)
      .map((message) => ({ role: message.role, content: message.content }));
    const nextHistory = [...priorHistory, { role: "user" as const, content: text }];

    const assistantId = nextId();
    setMessages((current) => [
      ...current,
      { id: nextId(), role: "user", content: text },
      { id: assistantId, role: "assistant", content: "", traces: [], streaming: true },
    ]);
    setInput("");

    let assistantContent = "";
    let traces: UiTrace[] = [];
    let streamError = false;

    const applyAssistant = (streaming: boolean) => {
      setMessages((current) => {
        const copy = [...current];
        const index = copy.findIndex((message) => message.id === assistantId);
        if (index === -1) return current;
        copy[index] = {
          ...copy[index],
          content: assistantContent,
          traces: [...traces],
          streaming,
        };
        return copy;
      });
    };

    const handleEvent = (event: AgentEvent) => {
      if (event.type === "tool_call") {
        traces = [
          ...traces,
          { name: event.name, args: event.args, status: "running" },
        ];
        applyAssistant(true);
        return;
      }
      if (event.type === "tool_result") {
        const nextTraces = [...traces];
        for (let index = nextTraces.length - 1; index >= 0; index -= 1) {
          const trace = nextTraces[index];
          if (trace && trace.name === event.name && trace.status === "running") {
            nextTraces[index] = {
              ...trace,
              status: event.ok ? "ok" : "error",
              ...(event.error ? { error: event.error.message } : {}),
            };
            break;
          }
        }
        traces = nextTraces;
        applyAssistant(true);
        if (CART_REFRESH_TOOLS.has(event.name)) {
          void refreshCart();
        }
        return;
      }
      if (event.type === "cart") {
        setCart(event.cart);
        return;
      }
      if (event.type === "order") {
        setLastOrder(event.order);
        void refreshCart();
        return;
      }
      if (event.type === "message") {
        assistantContent = event.content;
        applyAssistant(true);
        return;
      }
      if (event.type === "done") {
        setLastStage(event.stage);
        setLastMode(event.mode);
        return;
      }
      if (event.type === "error") {
        streamError = true;
        assistantContent = assistantContent
          ? `${assistantContent}\n\n${event.message}`
          : event.message;
        applyAssistant(true);
      }
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${getToken() ?? ""}`,
        },
        body: JSON.stringify({ messages: nextHistory }),
      });
      if (!response.ok) {
        const message = await apiError(response);
        setError(message);
        assistantContent = message;
        applyAssistant(false);
        return;
      }
      if (!response.body) {
        throw new Error("Streaming response had no body");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let separator = buffer.indexOf("\n\n");
        while (separator !== -1) {
          const chunk = buffer.slice(0, separator);
          buffer = buffer.slice(separator + 2);
          for (const line of chunk.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const raw = line.slice(5).trim();
            if (!raw) continue;
            try {
              handleEvent(JSON.parse(raw) as AgentEvent);
            } catch {
              // Ignore malformed events and keep the stream alive.
            }
          }
          separator = buffer.indexOf("\n\n");
        }
      }
      if (!assistantContent && !streamError) {
        assistantContent = "How would you like to proceed?";
      }
      applyAssistant(false);
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Unable to reach the Genie.";
      setError(message);
      assistantContent = assistantContent || message;
      applyAssistant(false);
    } finally {
      setSending(false);
      void refreshCart();
    }
  }

  if (!ready) {
    return (
      <main className="page-shell">
        <p className="muted">Loading…</p>
      </main>
    );
  }

  if (!account) {
    return (
      <main className="page-shell">
        <section className="card auth-card">
          <h1>Welcome to Twiggy Genie</h1>
          <p className="sub">
            Log in or create an account to chat with the Genie and place guarded food orders.
          </p>
          <div className="form-actions">
            <Link className="button" href="/login">
              Log in
            </Link>
            <Link className="button secondary" href="/signup">
              Sign up
            </Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <div className="chat-layout">
        <section className="card chat-card">
          <div className="chat-header">
            <div>
              <h1>Genie</h1>
              <div className="muted">
                {account.name ?? account.email ?? "Diner"} · {account.city} · {account.diet}
                {account.allergens.length > 0
                  ? ` · avoids ${account.allergens.join(", ")}`
                  : ""}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {lastStage ? <span className="stage-pill">{lastStage}</span> : null}
              {lastMode ? <span className="stage-pill">{lastMode}</span> : null}
            </div>
          </div>

          <div className="messages">
            {messages.length === 0 ? (
              <div className="empty">
                Ask for a dish, cuisine, or budget. For example: “Suggest a veg dinner under
                ₹400” or “Order 2 masala dosa from Dosa House”.
              </div>
            ) : null}
            {messages.map((message) => (
              <div key={message.id} className={`bubble ${message.role}`}>
                {message.content || (message.streaming ? "Thinking…" : "")}
                {message.role === "assistant" && message.traces && message.traces.length > 0 ? (
                  <div className="traces">
                    {message.traces.map((trace, index) => (
                      <div key={`${trace.name}-${index}`} className={`trace ${trace.status}`}>
                        <span className="dot" aria-hidden="true" />
                        <span>
                          <strong>{trace.name}</strong>{" "}
                          <span>{trace.status === "running" ? "running…" : trace.status}</span>
                          {trace.args && Object.keys(trace.args).length > 0 ? (
                            <span className="trace-detail"> {summarizeArgs(trace.args)}</span>
                          ) : null}
                          {trace.error ? (
                            <span className="trace-detail"> — {trace.error}</span>
                          ) : null}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {error ? (
            <div className="notice error" style={{ margin: "0 12px 12px" }}>
              {error}
            </div>
          ) : null}

          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage(input);
            }}
          >
            <input
              type="text"
              placeholder="Ask the Genie for food…"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={sending}
              aria-label="Message the Genie"
            />
            <button className="button" type="submit" disabled={sending || !input.trim()}>
              {sending ? "Sending…" : "Send"}
            </button>
          </form>
        </section>

        <aside className="card cart-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
            <div>
              <h2>Live cart</h2>
              <div className="muted">
                {cart?.restaurant
                  ? `${cart.restaurant.name}${cart.restaurantOpen === false ? " (closed)" : ""}`
                  : "No restaurant selected"}
              </div>
            </div>
            {cart && cart.items.length > 0 ? (
              <button className="button secondary small" type="button" onClick={clearCart}>
                Clear
              </button>
            ) : null}
          </div>

          {cartError ? (
            <div className="notice error" style={{ marginTop: 10 }}>
              {cartError}
            </div>
          ) : null}

          {!cart || cart.items.length === 0 ? (
            <p className="empty">Your cart is empty. Items appear here as the Genie adds them.</p>
          ) : (
            <>
              <ul className="cart-items">
                {cart.items.map((item) => (
                  <li key={item.dishId} className="cart-item">
                    <div>
                      <div className="name">{item.name}</div>
                      <div className="meta">
                        {formatRupees(item.unitPrice)} each · {item.vegType}
                        {item.allergens.length > 0
                          ? ` · contains ${item.allergens.join(", ")}`
                          : ""}
                      </div>
                    </div>
                    <div className="controls">
                      <button
                        className="button secondary small"
                        type="button"
                        aria-label={`Decrease ${item.name}`}
                        onClick={() => updateCartItem(item.dishId, item.quantity - 1)}
                      >
                        −
                      </button>
                      <span>{item.quantity}</span>
                      <button
                        className="button secondary small"
                        type="button"
                        aria-label={`Increase ${item.name}`}
                        onClick={() => updateCartItem(item.dishId, item.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="cart-total">
                <span>Total</span>
                <span>{formatRupees(cart.total)}</span>
              </div>
              {cart.requiresAbove2000Confirmation ? (
                <div className="high-value">
                  Above ₹2,000: the Genie will ask for a second explicit confirmation before
                  placing.
                </div>
              ) : null}
            </>
          )}

          {lastOrder ? (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
              <div className="muted">Last order</div>
              <div style={{ fontWeight: 600 }}>
                {String(lastOrder.id ?? "").slice(0, 8)}… · {String(lastOrder.status ?? "")}
              </div>
              <div className="muted">
                Total {formatRupees(Number(lastOrder.total ?? 0))} · ETA about{" "}
                {Number(lastOrder.etaMinutes ?? 0)} min
              </div>
            </div>
          ) : null}

          <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "center" }}>
            <Link href="/profile">Edit profile</Link>
            <button className="button secondary small" type="button" onClick={logout}>
              Log out
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}
