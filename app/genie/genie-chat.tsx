"use client";

import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  getToolName,
  isToolUIPart,
  type UIMessage,
} from "ai";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { PublicUser } from "@/lib/auth";
import type { CartView } from "@/lib/commerce";
import { DIET_LABELS } from "@/lib/constants";

const STARTER_PROMPTS = [
  "Find me a vegetarian lunch under ₹350",
  "Something nice",
  "Order spicy biryani near me",
];

const CART_MUTATING_TOOLS = new Set([
  "add_to_cart",
  "update_cart_item",
  "place_order",
  "preview_order",
]);

function formatErrorMessage(err: Error | undefined): string | null {
  if (!err) return null;
  const raw = err.message || "";
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Plain text message
  }
  if (/429|resource_exhausted|rate[\s_-]*limit|quota/i.test(raw)) {
    return "Gemini rate limit reached (HTTP 429). Please wait about 30–60 seconds and try again.";
  }
  return raw || "Something went wrong. Please try again.";
}

function getToolErrorFlag(output: unknown): boolean {
  return (
    typeof output === "object" &&
    output !== null &&
    "isError" in output &&
    (output as { isError?: unknown }).isError === true
  );
}

function ToolCallCard({
  toolName,
  state,
  input,
  output,
  errorText,
}: {
  toolName: string;
  state: string;
  input: unknown;
  output: unknown;
  errorText?: string;
}) {
  const isRunning = state === "input-streaming" || state === "input-available";
  const isBlocked = state === "output-error" || getToolErrorFlag(output);

  const badgeClass = isRunning
    ? "bg-amber-100 text-amber-800"
    : isBlocked
      ? "bg-red-100 text-red-700"
      : "bg-emerald-100 text-emerald-700";

  const statusLabel = isRunning ? "running…" : isBlocked ? "blocked" : "done";

  return (
    <details className="rounded-xl border border-stone-200 bg-stone-50 text-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-medium text-stone-700 hover:bg-stone-100/80">
        <span className="font-mono text-[11px] font-semibold text-stone-800">
          {toolName}
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
          {statusLabel}
        </span>
      </summary>
      <div className="space-y-2 border-t border-stone-200 px-3 py-2">
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
            Input
          </p>
          <pre className="max-h-36 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-stone-700">
            {JSON.stringify(input ?? {}, null, 2)}
          </pre>
        </div>
        {(output !== undefined || errorText) && (
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
              Output
            </p>
            <pre className="max-h-48 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-stone-700">
              {errorText ?? JSON.stringify(output, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </details>
  );
}

function renderInlineFormatting(text: string) {
  // Parse **bold** and `code` tokens cleanly into React elements (no raw HTML).
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.85em]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return token;
  });
}

function FormattedText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1 text-sm leading-relaxed">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }
        const bulletMatch = trimmed.match(/^[-*]\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex gap-2 pl-1">
              <span className="mt-0.5 shrink-0">•</span>
              <span className="min-w-0 break-words">
                {renderInlineFormatting(bulletMatch[1])}
              </span>
            </div>
          );
        }
        return (
          <p key={idx} className="break-words">
            {renderInlineFormatting(line)}
          </p>
        );
      })}
    </div>
  );
}

function renderMessageParts(message: UIMessage) {
  return message.parts.map((part, idx) => {
    if (part.type === "text") {
      return <FormattedText key={idx} text={part.text} />;
    }

    if (isToolUIPart(part)) {
      const name = getToolName(part);
      return (
        <ToolCallCard
          key={part.toolCallId}
          toolName={name}
          state={part.state}
          input={part.input}
          output={part.state === "output-available" ? part.output : undefined}
          errorText={part.state === "output-error" ? part.errorText : undefined}
        />
      );
    }

    return null;
  });
}

export function GenieChat({
  user,
  initialCart,
}: {
  user: PublicUser;
  initialCart: CartView;
}) {
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView>(initialCart);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const seenToolCallsRef = useRef<Set<string>>(new Set());
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/chat" }),
    []
  );

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { cart?: CartView };
      if (data.cart) {
        setCart(data.cart);
        setCartError(null);
      }
    } catch {
      // Keep previous cart view on transient error
    }
  }, []);

  const { messages, sendMessage, status, stop, error, clearError } = useChat({
    transport,
    onFinish: () => {
      void refreshCart();
    },
  });

  const isBusy = status === "submitted" || status === "streaming";
  const friendlyError = formatErrorMessage(error);

  // Refresh cart live whenever a cart-mutating tool finishes during streaming.
  useEffect(() => {
    let shouldRefresh = false;
    for (const msg of messages) {
      for (const part of msg.parts) {
        if (!isToolUIPart(part)) continue;
        if (part.state !== "output-available") continue;
        if (seenToolCallsRef.current.has(part.toolCallId)) continue;
        seenToolCallsRef.current.add(part.toolCallId);
        if (CART_MUTATING_TOOLS.has(getToolName(part))) {
          shouldRefresh = true;
        }
      }
    }
    if (shouldRefresh) {
      let cancelled = false;
      fetch("/api/cart", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { cart?: CartView } | null) => {
          if (!cancelled && data?.cart) {
            setCart(data.cart);
            setCartError(null);
          }
        })
        .catch(() => {
          // Keep previous cart view on transient error
        });
      return () => {
        cancelled = true;
      };
    }
  }, [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  async function handleSend(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    clearError();
    setInput("");
    await sendMessage({ text: trimmed });
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void handleSend(input);
  }

  async function handleCartQty(dishId: string, nextQty: number) {
    setCartBusy(true);
    setCartError(null);
    try {
      const res = await fetch("/api/cart", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: dishId, qty: nextQty }),
      });
      const data = (await res.json()) as { cart?: CartView; error?: string };
      if (!res.ok || !data.cart) {
        setCartError(data.error ?? "Could not update cart");
        return;
      }
      setCart(data.cart);
    } catch {
      setCartError("Network error updating cart");
    } finally {
      setCartBusy(false);
    }
  }

  async function handleClearCart() {
    setCartBusy(true);
    setCartError(null);
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      const data = (await res.json()) as { cart?: CartView; error?: string };
      if (res.ok && data.cart) {
        setCart(data.cart);
      }
    } catch {
      setCartError("Network error clearing cart");
    } finally {
      setCartBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* Chat panel */}
      <section className="flex h-[calc(100vh-11rem)] min-h-[520px] min-w-0 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
        <div className="border-b border-stone-200 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-semibold text-stone-900">
                Genie ordering chat
              </h1>
              <p className="text-xs text-stone-500">
                {user.city} · {DIET_LABELS[user.diet]} · Allergens blocked:{" "}
                {user.allergens.length > 0 ? user.allergens.join(", ") : "none"}
                {user.budget !== null ? ` · Budget ₹${user.budget}` : ""}
              </p>
            </div>
            <span className="rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-medium text-orange-700">
              MCP tools live
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {messages.length === 0 && (
            <div className="space-y-4 py-8 text-center">
              <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-100 text-xl font-bold text-orange-600">
                G
              </div>
              <div>
                <p className="text-sm font-semibold text-stone-900">
                  What are you craving today?
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  I always check your diet and allergens, show a preview first,
                  and wait for your yes before placing an order.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    className="rounded-full border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-orange-400 hover:bg-orange-50 hover:text-orange-700"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) => {
            const isUser = message.role === "user";
            return (
              <div
                key={message.id}
                className={`flex ${isUser ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] space-y-2 rounded-2xl px-4 py-3 ${
                    isUser
                      ? "bg-orange-500 text-white"
                      : "border border-stone-200 bg-white text-stone-900"
                  }`}
                >
                  {renderMessageParts(message)}
                </div>
              </div>
            );
          })}

          {isBusy && (
            <div className="flex justify-start">
              <div className="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-2 text-xs text-stone-500">
                Genie is thinking…
              </div>
            </div>
          )}

          {friendlyError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              <span>{friendlyError}</span>
              <button
                type="button"
                onClick={clearError}
                className="shrink-0 text-xs font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-2 border-t border-stone-200 p-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Ask Genie… e.g. "make it two", "swap the paneer", "yes"'
            disabled={isBusy}
            className="flex-1 rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 disabled:bg-stone-100"
          />
          {isBusy ? (
            <button
              type="button"
              onClick={stop}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
            >
              Send
            </button>
          )}
        </form>
      </section>

      {/* Live cart panel */}
      <aside className="h-fit min-w-0 space-y-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm lg:sticky lg:top-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-stone-900">
            Live cart
            {cart.item_count > 0 && (
              <span className="ml-2 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700">
                {cart.item_count}
              </span>
            )}
          </h2>
          {cart.items.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearCart()}
              disabled={cartBusy}
              className="text-xs font-medium text-stone-500 hover:text-red-600 disabled:opacity-50"
            >
              Clear
            </button>
          )}
        </div>

        {cartError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {cartError}
          </div>
        )}

        {cart.items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-stone-200 px-4 py-8 text-center text-xs text-stone-500">
            Your cart is empty. Ask Genie to find something tasty.
          </p>
        ) : (
          <div className="space-y-4">
            {cart.restaurant && (
              <div className="rounded-xl bg-stone-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-stone-900">
                    {cart.restaurant.name}
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      cart.restaurant.is_open
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-red-100 text-red-700"
                    }`}
                  >
                    {cart.restaurant.is_open ? "Open" : "Closed"}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  {cart.restaurant.cuisine}
                  {cart.eta_minutes !== null ? ` · ETA ~${cart.eta_minutes} min` : ""}
                </p>
              </div>
            )}

            <ul className="divide-y divide-stone-100">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-stone-900">
                        {item.name}
                      </p>
                      <p className="text-xs text-stone-500">
                        ₹{item.price} each · ₹{item.line_total}
                      </p>
                      {item.blocked_reason && (
                        <p className="mt-1 text-xs font-medium text-red-600">
                          Blocked: {item.blocked_reason}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={cartBusy}
                        onClick={() => void handleCartQty(item.dish_id, item.qty - 1)}
                        className="h-7 w-7 rounded-lg border border-stone-300 text-sm font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                        aria-label={`Decrease quantity of ${item.name}`}
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-xs font-semibold">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        disabled={cartBusy}
                        onClick={() => void handleCartQty(item.dish_id, item.qty + 1)}
                        className="h-7 w-7 rounded-lg border border-stone-300 text-sm font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                        aria-label={`Increase quantity of ${item.name}`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            {cart.requires_second_confirmation && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Above ₹{cart.confirm_above}: Genie will ask for confirmation
                twice before placing this order.
              </div>
            )}

            <div className="flex items-center justify-between border-t border-stone-200 pt-3">
              <span className="text-sm font-medium text-stone-600">Total</span>
              <span className="text-lg font-bold text-stone-900">
                ₹{cart.total}
              </span>
            </div>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleSend("Please preview my order")}
              className="w-full rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              Preview order in chat
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
