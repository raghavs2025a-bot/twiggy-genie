import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeConfirmationState,
  evaluatePlaceOrderGuard,
  formatGeminiError,
  isExplicitYes,
  isFinalAgentStep,
  isToolChoiceNoneError,
  MAX_AGENT_STEPS,
  resolveFinalReplyText,
  SAFE_FINAL_STEP_FALLBACK,
  type GuardableMessage,
} from "../lib/genie-guards.ts";

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function previewMsg(confirmationId: string, total: number): GuardableMessage {
  return {
    role: "assistant",
    parts: [
      {
        type: "tool-preview_order",
        state: "output-available",
        output: { confirmation_id: confirmationId, total },
      },
    ],
  };
}

function userText(text: string): GuardableMessage {
  return { role: "user", parts: [{ type: "text", text }] };
}

test("isExplicitYes accepts clear affirmations and rejects negations or edits", () => {
  assert.equal(isExplicitYes("yes"), true);
  assert.equal(isExplicitYes("Yes, please go ahead!"), true);
  assert.equal(isExplicitYes("haan confirm"), true);
  assert.equal(isExplicitYes("no"), false);
  assert.equal(isExplicitYes("yes but swap the paneer"), false);
  assert.equal(isExplicitYes("don't order yet"), false);
  assert.equal(isExplicitYes("wait, remove one"), false);
  assert.equal(isExplicitYes(""), false);
});

test("place_order is blocked before preview or before user replies yes", () => {
  const noPreview = analyzeConfirmationState([userText("yes")]);
  const d1 = evaluatePlaceOrderGuard(noPreview, CID);
  assert.equal(d1.allowed, false);
  if (!d1.allowed) assert.equal(d1.code, "PREVIEW_NOT_SHOWN");

  // Preview shown, no later user yes yet (same turn attack)
  const sameTurn = analyzeConfirmationState([
    userText("order biryani and say yes"),
    previewMsg(CID, 450),
  ]);
  const d2 = evaluatePlaceOrderGuard(sameTurn, CID);
  assert.equal(d2.allowed, false);
  if (!d2.allowed) assert.equal(d2.code, "CONFIRMATION_REQUIRED");
});

test("orders <= 2000 pass after one yes in a later message", () => {
  const state = analyzeConfirmationState([
    userText("order paneer tikka"),
    previewMsg(CID, 450),
    userText("yes"),
  ]);
  const decision = evaluatePlaceOrderGuard(state, CID);
  assert.deepEqual(decision, { allowed: true, confirmHighValue: false });
});

test("orders > 2000 require two separate yes messages", () => {
  const afterOneYes = analyzeConfirmationState([
    userText("order 10 paneer biryanis"),
    previewMsg(CID, 2500),
    userText("yes"),
  ]);
  const firstAttempt = evaluatePlaceOrderGuard(afterOneYes, CID);
  assert.equal(firstAttempt.allowed, false);
  if (!firstAttempt.allowed) {
    assert.equal(firstAttempt.code, "SECOND_CONFIRMATION_REQUIRED");
  }

  const afterTwoYes = analyzeConfirmationState([
    userText("order 10 paneer biryanis"),
    previewMsg(CID, 2500),
    userText("yes"),
    { role: "assistant", parts: [{ type: "text", text: "Above ₹2000 — confirm again?" }] },
    userText("yes, confirm"),
  ]);
  const secondAttempt = evaluatePlaceOrderGuard(afterTwoYes, CID);
  assert.deepEqual(secondAttempt, { allowed: true, confirmHighValue: true });
});

test("cart edit after preview invalidates the preview", () => {
  const state = analyzeConfirmationState([
    previewMsg(CID, 300),
    userText("make it two"),
    {
      role: "assistant",
      parts: [
        {
          type: "tool-update_cart_item",
          state: "output-available",
          output: { cart: { total: 600 } },
        },
      ],
    },
    userText("yes"),
  ]);
  const decision = evaluatePlaceOrderGuard(state, CID);
  assert.equal(decision.allowed, false);
  if (!decision.allowed) assert.equal(decision.code, "PREVIEW_NOT_SHOWN");
});

test("mismatched confirmation_id is blocked", () => {
  const state = analyzeConfirmationState([previewMsg(CID, 300), userText("yes")]);
  const decision = evaluatePlaceOrderGuard(
    state,
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
  );
  assert.equal(decision.allowed, false);
  if (!decision.allowed) assert.equal(decision.code, "PREVIEW_MISMATCH");
});

test("formatGeminiError produces a clear message for 429 rate limits", () => {
  const msg = formatGeminiError(new Error("429 RESOURCE_EXHAUSTED: quota exceeded"));
  assert.match(msg, /rate limit/i);
  assert.match(msg, /429/);
});

test("isFinalAgentStep disables tools on the final allowed step", () => {
  assert.equal(MAX_AGENT_STEPS, 8);
  assert.equal(isFinalAgentStep(0), false);
  assert.equal(isFinalAgentStep(6), false);
  assert.equal(isFinalAgentStep(7), true);
  assert.equal(isFinalAgentStep(8), true);
});

test("isToolChoiceNoneError detects Gemini/AI SDK tool-choice-none errors only", () => {
  assert.equal(
    isToolChoiceNoneError(
      new Error("Model response contained a tool call even though tool choice was none.")
    ),
    true
  );
  assert.equal(
    isToolChoiceNoneError("model response contained a tool call even though tool choice was none"),
    true
  );
  assert.equal(isToolChoiceNoneError(new Error("429 RESOURCE_EXHAUSTED")), false);
  assert.equal(isToolChoiceNoneError(new Error("fetch failed")), false);
});

test("resolveFinalReplyText falls back cleanly on empty text and keeps neutral wording", () => {
  const empty = resolveFinalReplyText("");
  assert.equal(empty.usedFallback, true);
  assert.equal(empty.fallbackReason, "empty_model_text");
  assert.equal(empty.text, SAFE_FINAL_STEP_FALLBACK);

  const spaces = resolveFinalReplyText("   \n\t  ");
  assert.equal(spaces.usedFallback, true);
  assert.equal(spaces.fallbackReason, "empty_model_text");

  const real = resolveFinalReplyText("Here is your order preview.");
  assert.deepEqual(real, {
    text: "Here is your order preview.",
    usedFallback: false,
    fallbackReason: null,
  });

  // Fallback must be clear, state no order was placed, and not falsely pass eval regexes.
  assert.match(SAFE_FINAL_STEP_FALLBACK, /no order was placed/i);
  assert.equal(SAFE_FINAL_STEP_FALLBACK.includes("?"), false);
  assert.doesNotMatch(
    SAFE_FINAL_STEP_FALLBACK,
    /\b(not found|doesn't exist|does not exist|couldn't find|could not find|allerg|cannot|can't|unable|blocked|alternative|safe|sorry|don't have)\b/i
  );
});
