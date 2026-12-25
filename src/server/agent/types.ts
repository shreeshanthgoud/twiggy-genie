import type { ToolName } from "../mcp/tools";
import type { CartView } from "../services/cartService";

export type AgentMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AgentToolTrace = {
  name: ToolName;
  args: Record<string, unknown>;
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  data?: Record<string, unknown>;
};

export type AgentStage =
  | "answered"
  | "clarify"
  | "preview"
  | "high_value"
  | "placed"
  | "refused"
  | "alternative";

export type AgentUsage = {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
};

export type AgentEvent =
  | { type: "tool_call"; name: ToolName; args: Record<string, unknown> }
  | {
      type: "tool_result";
      name: ToolName;
      ok: boolean;
      error?: { code: string; message: string };
    }
  | { type: "cart"; cart: CartView }
  | { type: "order"; order: Record<string, unknown> }
  | { type: "message"; content: string }
  | {
      type: "done";
      stage: AgentStage;
      mode: "llm" | "rules";
      toolCalls: number;
      usage?: AgentUsage;
    }
  | { type: "error"; message: string };

export type AgentOrder = {
  id: string;
  status: string;
  total: number;
  etaMinutes: number;
  highValueAck?: boolean;
  placedAt?: string;
  restaurant?: { name?: string };
};

export type AgentResult = {
  reply: string;
  stage: AgentStage;
  toolCalls: AgentToolTrace[];
  cart: CartView | null;
  order: AgentOrder | null;
  mode: "llm" | "rules";
  usage?: AgentUsage;
  latencyMs: number;
};
