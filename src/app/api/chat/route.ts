import { errorResponse, getRequiredProfile, readJsonBody } from "@/server/api/http";
import { runGenieTurn, type AgentEvent, type AgentMessage } from "@/server/agent/genie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseMessages(body: unknown): AgentMessage[] {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Body must be a JSON object");
  }
  const raw = (body as { messages?: unknown }).messages;
  if (!Array.isArray(raw)) throw new Error("messages must be an array");
  const messages: AgentMessage[] = [];
  for (const item of raw.slice(-40)) {
    if (!item || typeof item !== "object") continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === "user" || role === "assistant") && typeof content === "string") {
      const trimmed = content.slice(0, 4000);
      if (trimmed.trim() !== "") messages.push({ role, content: trimmed });
    }
  }
  if (messages.length === 0 || messages[messages.length - 1]?.role !== "user") {
    throw new Error("messages must end with a user message");
  }
  return messages;
}

export async function POST(request: Request) {
  try {
    const profile = await getRequiredProfile(request);
    const body = await readJsonBody(request);
    let messages: AgentMessage[];
    try {
      messages = parseMessages(body);
    } catch (error) {
      return Response.json(
        {
          error: {
            code: "BAD_REQUEST",
            message: error instanceof Error ? error.message : "Invalid messages",
          },
        },
        { status: 400 },
      );
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: AgentEvent) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        };
        try {
          await runGenieTurn(
            { userId: profile.userId, profile },
            messages,
            send,
          );
        } catch (error) {
          console.error("Chat error:", error);
          send({
            type: "error",
            message: "Something went wrong while processing your request.",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
