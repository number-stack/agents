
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
            "X-NEXUS-KEY": env.NEXUS_ACCESS_KEY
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
              text: JSON.stringify(result)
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
              : "Connection error"
          }]
        };
      }
    }
  );

  return server;
}

const handler = createMcpHandler(
  () => createServer(globalThis.env as Env)
);

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (!env.NEXUS_ACCESS_KEY) {
      return new Response("Missing NEXUS_ACCESS_KEY", {
        status: 500
      });
    }

    const authorization =
      request.headers.get("Authorization");

    if (authorization !== `Bearer ${env.NEXUS_ACCESS_KEY}`) {
      return new Response("Unauthorized", {
        status: 401
      });
    }

    return handler(request, env, ctx);
  }
} satisfies ExportedHandler<Env>;
