import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { handleMobileRequest } from "./artemis";

interface Env {
  NEXUS_MCP_TOKEN: string;
  ARTEMIS_BASE_URL?: string;
  ARTEMIS_ACCESS_CLIENT_ID?: string;
  ARTEMIS_ACCESS_CLIENT_SECRET?: string;
}

const GEMINI_WORKER_URL = "https://nexus-ai-hub.vivozl559.workers.dev";

const geminiEnv = env as unknown as {
  NEXUS_ACCESS_KEY: string;
};

function createServer() {
  const server = new McpServer({
    name: "NEXUS AI HUB",
    version: "1.0.0"
  });

  server.registerTool(
    "ask_gemini",
    {
      description: "Send a prompt to Gemini through NEXUS AI HUB.",
      inputSchema: {
        prompt: z.string().min(1).max(10000)
      }
    },
    async ({ prompt }) => {
      try {
        const response = await fetch(GEMINI_WORKER_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-NEXUS-KEY": geminiEnv.NEXUS_ACCESS_KEY
          },
          body: JSON.stringify({ input: prompt })
        });

        const result = (await response.json()) as {
          success?: boolean;
          answer?: string;
          error?: string;
        };

        if (!response.ok || !result.success) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: result.error || "Gemini request failed"
              }
            ]
          };
        }

        return {
          content: [
            {
              type: "text" as const,
              text: result.answer || "Empty response"
            }
          ]
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: error instanceof Error ? error.message : "Unknown error"
            }
          ]
        };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(createServer);

interface McpResponse {
  result?: {
    tools?: Array<{ name?: string }>;
    content?: Array<{ text?: string }>;
    isError?: boolean;
  };
  error?: unknown;
  parseError?: boolean;
  responseText?: string;
}

async function readMcpResponse(response: Response): Promise<McpResponse> {
  const raw = await response.text();
  try {
    return JSON.parse(raw) as McpResponse;
  } catch {
    const dataLine = raw.split("\n").find((line) => line.startsWith("data:"));
    if (dataLine) {
      try {
        return JSON.parse(dataLine.slice(5).trim()) as McpResponse;
      } catch {
        // Return a structured parse failure below.
      }
    }
    return { parseError: true, responseText: raw.slice(0, 1000) };
  }
}

export default {
  async fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
    if (!bindings.NEXUS_MCP_TOKEN) {
      return new Response("Missing NEXUS_MCP_TOKEN", {
        status: 500
      });
    }

    const url = new URL(request.url);
    const authorization = request.headers.get("Authorization");

    if (authorization !== `Bearer ${bindings.NEXUS_MCP_TOKEN}`) {
      return new Response("Unauthorized", {
        status: 401
      });
    }

    const mobileResponse = await handleMobileRequest(request, bindings);
    if (mobileResponse) return mobileResponse;

    if (url.pathname === "/self-test") {
      if (request.method !== "POST") {
        return Response.json(
          { success: false, error: "Use POST" },
          { status: 405 }
        );
      }

      try {
        const commonHeaders = {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Host: new URL(request.url).host,
          "MCP-Protocol-Version": "2025-11-25"
        };

        const listRequest = new Request(new URL("/mcp", request.url), {
          method: "POST",
          headers: {
            ...commonHeaders,
            "Mcp-Method": "tools/list"
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
            params: {}
          })
        });

        const listResponse = await handler(listRequest, bindings, ctx);
        const listResult = await readMcpResponse(listResponse);
        const tools = listResult.result?.tools ?? [];
        const toolFound = tools.some((tool) => tool.name === "ask_gemini");

        if (!listResponse.ok || !toolFound) {
          return Response.json(
            {
              success: false,
              stage: "tools/list",
              http_status: listResponse.status,
              ask_gemini_found: toolFound,
              response: listResult
            },
            { status: 502 }
          );
        }

        const callRequest = new Request(new URL("/mcp", request.url), {
          method: "POST",
          headers: {
            ...commonHeaders,
            "Mcp-Method": "tools/call",
            "Mcp-Name": "ask_gemini"
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: "ask_gemini",
              arguments: {
                prompt: "Reply with exactly: NEXUS MCP TEST SUCCESS"
              }
            }
          })
        });

        const callResponse = await handler(callRequest, bindings, ctx);
        const callResult = await readMcpResponse(callResponse);
        const content = callResult.result?.content ?? [];
        const answer = content.map((item) => item.text ?? "").join("\n");
        const geminiSuccess =
          callResponse.ok &&
          !callResult.error &&
          !callResult.result?.isError &&
          answer.includes("NEXUS MCP TEST SUCCESS");

        return Response.json(
          {
            success: geminiSuccess,
            authentication: "passed",
            tools_list: listResponse.ok ? "passed" : "failed",
            ask_gemini_registered: toolFound,
            tools_call: callResponse.ok ? "completed" : "failed",
            gemini_success: geminiSuccess,
            answer: answer || undefined,
            protocol: "2025-11-25 stateless HTTP"
          },
          { status: geminiSuccess ? 200 : 502 }
        );
      } catch (error) {
        return Response.json(
          {
            success: false,
            stage: "self-test",
            error: error instanceof Error ? error.message : "Unknown error"
          },
          { status: 500 }
        );
      }
    }

    return handler(request, bindings, ctx);
  }
} satisfies ExportedHandler<Env>;
