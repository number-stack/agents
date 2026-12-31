
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

interface Env {
  NEXUS_ACCESS_KEY: string;
}

const GEMINI_WORKER_URL =
  "https://nexus-ai-hub.vivozl559.workers.dev";

function createServer(env: Env) {
  const server = new McpServer({
    name: "NEXUS AI HUB",
    version: "1.0.0"
  });

  server.registerTool(
    "ask_gemini",
    {
      description:
        "Send instructions to Gemini Helium through NEXUS AI HUB and return its answer.",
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
            "X-NEXUS-KEY": env.NEXUS_ACCESS_KEY
          },
          body: JSON.stringify({
            input: prompt
          })
        });

        const result = await response.json() as {
          success?: boolean;
          answer?: string;
          error?: string;
          details?: unknown;
        };

        if (!response.ok || !result.success) {
          return {
            isError: true,
            content: [{
              type: "text" as const,
              text: JSON.stringify(result)
            }]
          };
        }

        return {
          content: [{
            type: "text" as const,
            text: result.answer || "Gemini returned an empty response."
          }]
        };

      } catch (error) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: error instanceof Error
              ? error.message
              : "Unknown connection error"
          }]
        };
      }
    }
  );

  return server;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("NEXUS MCP SERVER ONLINE");
    }

    if (url.pathname !== "/mcp") {
      return new Response("Not Found", { status: 404 });
    }

    if (!env.NEXUS_ACCESS_KEY) {
      return new Response("Missing NEXUS_ACCESS_KEY", {
        status: 500
      });
    }

    const authorization = request.headers.get("Authorization");

    if (authorization !== `Bearer ${env.NEXUS_ACCESS_KEY}`) {
      return new Response("Unauthorized", {
        status: 401
      });
    }

    const handler = createMcpHandler(
      () => createServer(env)
    );

    return handler(request, env, ctx);
  }
};
