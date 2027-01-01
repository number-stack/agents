import assert from "node:assert/strict";
import test from "node:test";
import { handleMobileRequest } from "./artemis";

const env = {
  ARTEMIS_BASE_URL: "https://phone.example.com",
  ARTEMIS_ACCESS_CLIENT_ID: "test-client-id",
  ARTEMIS_ACCESS_CLIENT_SECRET: "test-client-secret"
};

test("status forwards through Cloudflare Access", async () => {
  let headers: Headers | undefined;
  const response = await handleMobileRequest(
    new Request("https://nexus.example.com/api/mobile/status"),
    env,
    async (_input, init) => {
      headers = new Headers(init?.headers);
      return Response.json({ status: "ready" });
    }
  );

  assert.equal(response?.status, 200);
  assert.equal(headers?.get("CF-Access-Client-Id"), "test-client-id");
  assert.equal(headers?.get("CF-Access-Client-Secret"), "test-client-secret");
});

test("task submission selects the only connected device and uses Pro verification", async () => {
  const calls: Array<{ url: string; body?: JsonValue }> = [];
  const response = await handleMobileRequest(
    new Request("https://nexus.example.com/api/mobile/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal: "Open Settings and read the Wi-Fi status." })
    }),
    env,
    async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as JsonValue) : undefined;
      calls.push({ url, body });
      if (url.endsWith("/api/devices")) {
        return Response.json({ devices: [{ serial: "device-1", state: "device", model: "Android" }] });
      }
      return Response.json({
        status: "queued",
        tasks: [{ session_id: body?.session_id, status: "queued" }]
      });
    }
  );

  assert.equal(response?.status, 202);
  const submitted = calls.find((call) => call.url.endsWith("/api/run"));
  assert.equal(submitted?.body?.device_serial, "device-1");
  assert.equal(submitted?.body?.profile, "pro");
  assert.equal(submitted?.body?.verification_level, "final");
});

test("multiple devices require an explicit device serial", async () => {
  const response = await handleMobileRequest(
    new Request("https://nexus.example.com/api/mobile/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal: "Open Settings." })
    }),
    env,
    async () =>
      Response.json({
        devices: [
          { serial: "device-1", state: "device" },
          { serial: "device-2", state: "device" }
        ]
      })
  );

  assert.equal(response?.status, 409);
  const body = (await response?.json()) as { error: string };
  assert.match(body.error, /select device_serial/);
});

test("insecure ARTEMIS URLs are rejected", async () => {
  const response = await handleMobileRequest(
    new Request("https://nexus.example.com/api/mobile/status"),
    { ...env, ARTEMIS_BASE_URL: "http://phone.example.com" },
    async () => {
      throw new Error("fetch must not run");
    }
  );

  assert.equal(response?.status, 503);
});

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
