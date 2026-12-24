import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateToken } from "../services/authService";
import { getProfile, type UserProfile } from "../services/profileService";
import { createGenieMcpServer } from "./server";

function jsonRpcError(status: number, code: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        ...headers,
      },
    },
  );
}

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

async function authenticateRequest(
  request: Request,
): Promise<{ userId: string; profile: UserProfile } | null> {
  const token = getBearerToken(request);
  if (!token) return null;
  const auth = await authenticateToken(token);
  if (!auth) return null;
  const profile = await getProfile(auth.userId);
  if (!profile) return null;
  return { userId: auth.userId, profile };
}

export async function handleMcpRequest(request: Request): Promise<Response> {
  try {
    const auth = await authenticateRequest(request);
    if (!auth) {
      return jsonRpcError(401, -32001, "Unauthorized", {
        "www-authenticate": "Bearer",
      });
    }

    const server = createGenieMcpServer(auth);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (error) {
    console.error("MCP request error:", error);
    return jsonRpcError(500, -32603, "Internal server error");
  }
}
