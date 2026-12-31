
import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "nexus-mcp",
    compatibilityDate: "2026-06-11",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    observability: {
      logs: {
        enabled: true
      },
      traces: {
        enabled: true
      }
    }
  }
});
