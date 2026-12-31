
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

interface Env {
  NEXUS_MCP_TOKEN: string;
}

const GEMINI_WORKER_URL =
  "https://nexus-ai-hub.vivozl559.workers.dev";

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
      description:
        "Send a prompt to Gemini through NEXUS AI HUB.",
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

        const result = await response.json() as {
          success?: boolean;
          answer?: string;
          error?: string;
        };

        if (!response.ok || !result.success) {
          return {
            isError: true,
            content: [{
              type: "text" as const,
              text: result.error || "Gemini request failed"
            }]
          };
        }

        return {
          content: [{
            type: "text" as const,
            text: result.answer || "Empty response"
          }]
        };
      } catch (error) {
        return {
          isError: true,
          content: [{
            type: "text" as const,
            text: error instanceof Error
              ? error.message
              : "Unknown error"
          }]
        };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(createServer);

export default {
  fetch(
    request: Request,
    bindings: Env,
    ctx: ExecutionContext
  ) {
    if (!bindings.NEXUS_MCP_TOKEN) {
      return new Response("Missing NEXUS_MCP_TOKEN", {
        status: 500
      });
    }

    const authorization =
      request.headers.get("Authorization");

    if (
      authorization !==
      `Bearer ${bindings.NEXUS_MCP_TOKEN}`
    ) {
      return new Response("Unauthorized", {
        status: 401
      });
    }

    return handler(request, bindings, ctx);
  }
} satisfies ExportedHandler<Env>;
