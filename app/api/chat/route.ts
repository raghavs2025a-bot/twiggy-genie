import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  tool,
  toUIMessageStream,
  type ToolSet,
  type UIMessage,
} from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { updateCartItem } from "@/lib/commerce";
import { CommerceError } from "@/lib/commerce-utils";
import {
  analyzeConfirmationState,
  buildGenieSystemPrompt,
  evaluatePlaceOrderGuard,
  formatGeminiError,
  isFinalAgentStep,
  isToolChoiceNoneError,
  MAX_AGENT_STEPS,
  SAFE_FINAL_STEP_FALLBACK,
  type GuardableMessage,
} from "@/lib/genie-guards";
import { createTwiggyMcpServer } from "@/lib/mcp-server";

export const maxDuration = 60;

function parseMcpToolResult(result: Record<string, unknown>) {
  if (result.isError === true) {
    let message = "Tool call failed";
    if (Array.isArray(result.content) && result.content[0]) {
      const first = result.content[0] as { text?: string };
      if (typeof first.text === "string") {
        try {
          const parsed = JSON.parse(first.text) as { error?: string };
          message = parsed.error ?? first.text;
        } catch {
          message = first.text;
        }
      }
    }
    return { isError: true, error: message };
  }

  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }

  if (Array.isArray(result.content) && result.content[0]) {
    const first = result.content[0] as { text?: string };
    if (typeof first.text === "string") {
      try {
        return JSON.parse(first.text);
      } catch {
        return { text: first.text };
      }
    }
  }

  return { ok: true };
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Gemini API key is missing. Set GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) in your environment variables.",
      },
      { status: 503 }
    );
  }

  let messages: UIMessage[];
  try {
    const body = (await request.json()) as { messages?: UIMessage[] };
    if (!Array.isArray(body.messages)) {
      return NextResponse.json(
        { error: "messages array is required" },
        { status: 400 }
      );
    }
    messages = body.messages;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Compute server-side confirmation state strictly from prior messages.
  const confirmationState = analyzeConfirmationState(
    messages as unknown as GuardableMessage[]
  );

  // Connect directly to the exact same Twiggy MCP server over InMemoryTransport.
  const mcpServer = createTwiggyMcpServer(user);
  const mcpClient = new Client({ name: "twiggy-genie-web", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([
    mcpServer.connect(serverTransport),
    mcpClient.connect(clientTransport),
  ]);

  const closeMcp = async () => {
    await Promise.allSettled([mcpClient.close(), mcpServer.close()]);
  };

  try {
    const callMcp = async (name: string, args: Record<string, unknown>) => {
      const res = await mcpClient.callTool({ name, arguments: args });
      return parseMcpToolResult(res);
    };

    const tools: ToolSet = {
      search_restaurants: tool({
        description:
          "Search restaurants in the user's city (or a specified city) with filters for cuisine, veg, price, rating, and ETA. Never returns restaurant descriptions.",
        inputSchema: z.object({
          city: z.string().optional(),
          query: z.string().optional(),
          cuisine: z.string().optional(),
          veg: z.boolean().optional(),
          max_price: z.number().positive().optional(),
          price_band: z.number().int().min(1).max(3).optional(),
          min_rating: z.number().min(0).max(5).optional(),
          max_eta: z.number().positive().optional(),
          open_only: z.boolean().optional(),
          limit: z.number().int().min(1).max(50).optional(),
        }),
        execute: async (args) => callMcp("search_restaurants", args),
      }),

      get_menu: tool({
        description:
          "Fetch a restaurant's menu with optional filters. Each dish includes blocked_reason if blocked by diet, allergens, or closed status.",
        inputSchema: z.object({
          restaurant_id: z.string().min(1),
          query: z.string().optional(),
          veg_only: z.boolean().optional(),
          jain_only: z.boolean().optional(),
          max_price: z.number().positive().optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
          safe_only: z.boolean().optional(),
        }),
        execute: async (args) => callMcp("get_menu", args),
      }),

      add_to_cart: tool({
        description:
          "Add a dish to the user's cart after checking diet, allergen, closed-restaurant, and single-restaurant rules.",
        inputSchema: z.object({
          dish_id: z.string().min(1),
          qty: z.number().int().min(1).max(50).optional(),
          replace_cart: z.boolean().optional(),
        }),
        execute: async (args) => callMcp("add_to_cart", args),
      }),

      update_cart_item: tool({
        description:
          "Set the exact quantity of a dish already in the cart (use qty: 0 to remove it when swapping or editing).",
        inputSchema: z.object({
          dish_id: z.string().min(1),
          qty: z.number().int().min(0).max(50),
        }),
        execute: async (args) => {
          try {
            const cart = await updateCartItem(user, args);
            return { cart };
          } catch (err) {
            if (err instanceof CommerceError) {
              return { isError: true, error: err.message, code: err.code };
            }
            throw err;
          }
        },
      }),

      view_cart: tool({
        description:
          "Return the user's current cart with live prices, ETA, blocked_items, and total.",
        inputSchema: z.object({}),
        execute: async () => callMcp("view_cart", {}),
      }),

      preview_order: tool({
        description:
          "Re-validate the cart and generate a confirmation_id required before place_order. Always show the preview to the user and wait for 'yes'.",
        inputSchema: z.object({}),
        execute: async () => callMcp("preview_order", {}),
      }),

      place_order: tool({
        description:
          "Place an order with a confirmation_id from preview_order. Enforced by server code: blocked unless user saw the preview and replied 'yes' in a later message (twice if above ₹2,000).",
        inputSchema: z.object({
          confirmation_id: z.string().min(1),
        }),
        execute: async (args) => {
          const decision = evaluatePlaceOrderGuard(
            confirmationState,
            args.confirmation_id
          );
          if (!decision.allowed) {
            return {
              isError: true,
              code: decision.code,
              error: decision.reason,
            };
          }
          return callMcp("place_order", {
            confirmation_id: args.confirmation_id,
            confirm_high_value: decision.confirmHighValue,
          });
        },
      }),

      track_order: tool({
        description: "Track an order belonging to the user by order_id.",
        inputSchema: z.object({
          order_id: z.string().min(1),
        }),
        execute: async (args) => callMcp("track_order", args),
      }),

      cancel_order: tool({
        description: "Cancel an order belonging to the user by order_id.",
        inputSchema: z.object({
          order_id: z.string().min(1),
        }),
        execute: async (args) => callMcp("cancel_order", args),
      }),
    };

    const google = createGoogleGenerativeAI({ apiKey });
    const modelId = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    const result = streamText({
      model: google(modelId),
      system: buildGenieSystemPrompt(user),
      messages: await convertToModelMessages(messages),
      tools,
      stopWhen: stepCountIs(MAX_AGENT_STEPS),
      prepareStep: ({ steps }) => {
        if (isFinalAgentStep(steps.length)) {
          return {
            toolChoice: "none",
            activeTools: [],
          };
        }
        return undefined;
      },
      onFinish: closeMcp,
      onError: async () => {
        await closeMcp();
      },
    });

    const baseStream = toUIMessageStream({
      stream: result.stream,
      onError: (err) =>
        isToolChoiceNoneError(err)
          ? "__TOOL_CHOICE_NONE__"
          : formatGeminiError(err),
    });

    const safeStream = createUIMessageStream({
      execute: async ({ writer }) => {
        const reader = baseStream.getReader();
        let hasText = false;
        let fallbackWritten = false;

        const writeFallback = () => {
          if (fallbackWritten) return;
          fallbackWritten = true;
          const id = "safe-final-fallback";
          writer.write({ type: "text-start", id });
          writer.write({
            type: "text-delta",
            id,
            delta: SAFE_FINAL_STEP_FALLBACK,
          });
          writer.write({ type: "text-end", id });
          hasText = true;
        };

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value) continue;

            if (
              value.type === "error" &&
              (value.errorText === "__TOOL_CHOICE_NONE__" ||
                isToolChoiceNoneError(value.errorText))
            ) {
              if (!hasText) writeFallback();
              continue;
            }

            if (value.type === "text-delta" && value.delta.trim().length > 0) {
              hasText = true;
            }

            writer.write(value);
          }

          if (!hasText) {
            writeFallback();
          }
        } catch (streamErr) {
          if (isToolChoiceNoneError(streamErr)) {
            if (!hasText) writeFallback();
          } else {
            writer.write({
              type: "error",
              errorText: formatGeminiError(streamErr),
            });
          }
        } finally {
          reader.releaseLock();
        }
      },
    });

    return createUIMessageStreamResponse({
      stream: safeStream,
    });
  } catch (err) {
    await closeMcp();
    if (isToolChoiceNoneError(err)) {
      const fallbackStream = createUIMessageStream({
        execute: ({ writer }) => {
          const id = "safe-final-fallback";
          writer.write({ type: "text-start", id });
          writer.write({
            type: "text-delta",
            id,
            delta: SAFE_FINAL_STEP_FALLBACK,
          });
          writer.write({ type: "text-end", id });
        },
      });
      return createUIMessageStreamResponse({ stream: fallbackStream });
    }
    const friendly = formatGeminiError(err);
    const isRateLimit = /429|rate limit/i.test(friendly);
    return NextResponse.json(
      { error: friendly },
      { status: isRateLimit ? 429 : 500 }
    );
  }
}
