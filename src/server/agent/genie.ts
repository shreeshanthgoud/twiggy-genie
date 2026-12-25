import type { ToolContext } from "../mcp/tools";
import { isLlmConfigured, runLlmTurn } from "./llm";
import { runRulesTurn } from "./rules";
import type { AgentEvent, AgentMessage, AgentResult } from "./types";

export type { AgentEvent, AgentMessage, AgentResult } from "./types";

export async function runGenieTurn(
  context: ToolContext,
  messages: AgentMessage[],
  emit?: (event: AgentEvent) => void,
): Promise<AgentResult> {
  const start = Date.now();
  let emittedToolEvents = false;
  const forward = (event: AgentEvent) => {
    if (event.type === "tool_call" || event.type === "tool_result") {
      emittedToolEvents = true;
    }
    emit?.(event);
  };

  let result: AgentResult;
  if (isLlmConfigured()) {
    try {
      result = await runLlmTurn(context, messages, forward);
    } catch (error) {
      console.error("LLM agent failed:", error);
      if (emittedToolEvents) {
        result = {
          reply:
            "I ran into an issue while talking to the language model. Please try again.",
          stage: "answered",
          toolCalls: [],
          cart: null,
          order: null,
          mode: "llm",
          latencyMs: 0,
        };
      } else {
        result = await runRulesTurn(context, messages, forward);
      }
    }
  } else {
    result = await runRulesTurn(context, messages, forward);
  }

  result.latencyMs = Date.now() - start;
  emit?.({ type: "message", content: result.reply });
  emit?.({
    type: "done",
    stage: result.stage,
    mode: result.mode,
    toolCalls: result.toolCalls.length,
    ...(result.usage ? { usage: result.usage } : {}),
  });
  return result;
}
