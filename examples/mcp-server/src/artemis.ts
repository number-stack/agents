export interface ArtemisBindings {
  ARTEMIS_BASE_URL?: string;
  ARTEMIS_ACCESS_CLIENT_ID?: string;
  ARTEMIS_ACCESS_CLIENT_SECRET?: string;
}

type JsonObject = Record<string, unknown>;
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface UpstreamResult {
  ok: boolean;
  status: number;
  data: unknown;
}

function jsonError(error: string, status: number, extra: JsonObject = {}): Response {
  return Response.json({ success: false, error, ...extra }, { status });
}

function getArtemisConfig(env: ArtemisBindings) {
  if (!env.ARTEMIS_BASE_URL || !env.ARTEMIS_ACCESS_CLIENT_ID || !env.ARTEMIS_ACCESS_CLIENT_SECRET) {
    throw new Error(
      "ARTEMIS is not configured. Set ARTEMIS_BASE_URL and the Cloudflare Access service-token secrets.",
    );
  }

  const url = new URL(env.ARTEMIS_BASE_URL);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("ARTEMIS_BASE_URL must be a clean HTTPS URL protected by Cloudflare Access.");
  }

  return {
    baseUrl: url.toString().replace(/\/$/, ""),
    headers: {
      Accept: "application/json",
      "CF-Access-Client-Id": env.ARTEMIS_ACCESS_CLIENT_ID,
      "CF-Access-Client-Secret": env.ARTEMIS_ACCESS_CLIENT_SECRET,
    },
  };
}

async function callArtemis(
  env: ArtemisBindings,
  path: string,
  method: "GET" | "POST" = "GET",
  body?: JsonObject,
  fetcher: Fetcher = fetch,
): Promise<UpstreamResult> {
  try {
    const config = getArtemisConfig(env);
    const response = await fetcher(new URL(path, config.baseUrl), {
      method,
      headers: {
        ...config.headers,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const raw = await response.text();
    let data: unknown = null;
    if (raw) {
      try {
        data = JSON.parse(raw) as unknown;
      } catch {
        return {
          ok: false,
          status: 502,
          data: { success: false, error: "ARTEMIS returned a non-JSON response." }
        };
      }
    }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return {
      ok: false,
      status: 503,
      data: {
        success: false,
        error: error instanceof Error ? error.message : "Could not reach ARTEMIS.",
      },
    };
  }
}

function objectValue(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function deviceList(payload: unknown): JsonObject[] {
  const root = objectValue(payload);
  const values = Array.isArray(payload) ? payload : root?.devices;
  return Array.isArray(values)
    ? values.map(objectValue).filter((value): value is JsonObject => value !== null)
    : [];
}

function deviceSerial(device: JsonObject): string | null {
  const value = device.serial ?? device.device_serial ?? device.device_id;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isDeviceUnavailable(device: JsonObject): boolean {
  const state = String(device.state ?? device.status ?? "").toLowerCase();
  return (
    device.busy === true ||
    device.is_busy === true ||
    ["busy", "running", "locked", "offline", "unauthorized", "disconnected"].includes(state)
  );
}

function validTaskId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function handleMobileRequest(
  request: Request,
  env: ArtemisBindings,
  fetcher: Fetcher = fetch,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/mobile/")) return null;

  const method = request.method.toUpperCase();
  if (method === "GET" && url.pathname === "/api/mobile/status") {
    const result = await callArtemis(env, "/api/status", "GET", undefined, fetcher);
    return Response.json(result.data, { status: result.status });
  }
  if (method === "GET" && url.pathname === "/api/mobile/readiness") {
    const result = await callArtemis(env, "/api/system/readiness", "GET", undefined, fetcher);
    return Response.json(result.data, { status: result.status });
  }
  if (method === "GET" && url.pathname === "/api/mobile/devices") {
    const result = await callArtemis(env, "/api/devices", "GET", undefined, fetcher);
    return Response.json(result.data, { status: result.status });
  }

  if (method === "POST" && url.pathname === "/api/mobile/tasks") {
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      return jsonError("Request body must be valid JSON.", 400);
    }

    const body = objectValue(input);
    const goal = body?.goal;
    const profile = body?.profile ?? "pro";
    const requestedSerial = body?.device_serial;
    if (typeof goal !== "string" || !goal.trim() || goal.length > 10000) {
      return jsonError("goal must be a non-empty string of at most 10000 characters.", 400);
    }
    if (profile !== "flash" && profile !== "pro") {
      return jsonError("profile must be flash or pro.", 400);
    }
    if (
      requestedSerial !== undefined &&
      (typeof requestedSerial !== "string" || !requestedSerial.trim())
    ) {
      return jsonError("device_serial must be a non-empty string when provided.", 400);
    }

    const listed = await callArtemis(env, "/api/devices", "GET", undefined, fetcher);
    if (!listed.ok) return Response.json(listed.data, { status: listed.status });
    const devices = deviceList(listed.data);
    if (devices.length === 0) {
      return jsonError("No Android device is connected to ARTEMIS.", 409);
    }

    let selected: JsonObject | undefined;
    if (typeof requestedSerial === "string") {
      selected = devices.find((device) => deviceSerial(device) === requestedSerial.trim());
      if (!selected) return jsonError("The requested device_serial is not connected.", 400);
    } else if (devices.length === 1) {
      selected = devices[0];
    } else {
      return jsonError(
        "More than one Android device is connected; select device_serial explicitly.",
        409,
        {
          devices: devices.map((device) => ({
            serial: deviceSerial(device),
            model: device.model ?? null,
            state: device.state ?? device.status ?? "unknown",
          })),
        },
      );
    }

    if (!selected) return jsonError("No eligible Android device was selected.", 409);

    const selectedSerial = deviceSerial(selected);
    if (!selectedSerial) {
      return jsonError("ARTEMIS returned a device without a serial number.", 502);
    }

    if (isDeviceUnavailable(selected)) {
      return jsonError("The selected Android device is busy or unavailable.", 409, {
        device_serial: selectedSerial,
      });
    }

    const taskId = crypto.randomUUID();
    const taskBody: JsonObject = {
      goal: goal.trim(),
      profile,
      session_id: taskId,
      ingress: "nexus_http",
      device_serial: selectedSerial,
    };
    if (profile === "pro") taskBody.verification_level = "final";

    const submitted = await callArtemis(env, "/api/run", "POST", taskBody, fetcher);
    if (!submitted.ok) return Response.json(submitted.data, { status: submitted.status });

    const response = objectValue(submitted.data);
    const tasks = response?.tasks;
    const firstTask = Array.isArray(tasks) ? objectValue(tasks[0]) : null;
    if (!firstTask || !(firstTask.task_id || firstTask.session_id || firstTask.id)) {
      return jsonError("ARTEMIS did not confirm task admission.", 502);
    }

    return Response.json(
      {
        success: true,
        task_id: firstTask.task_id ?? firstTask.session_id ?? firstTask.id,
        status: firstTask.status ?? response?.status ?? "queued",
        device_serial: selectedSerial,
      },
      { status: 202 },
    );
  }

  const taskMatch = url.pathname.match(/^\/api\/mobile\/tasks\/([^/]+)(\/stop)?$/);
  if (taskMatch) {
    const taskId = taskMatch[1];
    const stop = taskMatch[2] === "/stop";
    if (!validTaskId(taskId)) return jsonError("task_id must be a valid UUID.", 400);

    if (stop && method === "POST") {
      const result = await callArtemis(env, "/api/stop", "POST", { session_id: taskId }, fetcher);
      return Response.json(result.data, { status: result.status });
    }
    if (!stop && method === "GET") {
      const result = await callArtemis(env, `/api/sessions/${taskId}`, "GET", undefined, fetcher);
      if (result.status !== 404) return Response.json(result.data, { status: result.status });

      const scheduler = await callArtemis(env, "/api/status", "GET", undefined, fetcher);
      const state = objectValue(scheduler.data);
      for (const key of ["queue", "active_tasks"]) {
        const rows = state?.[key];
        if (!Array.isArray(rows)) continue;
        const match = rows.map(objectValue).find((row) => {
          const id = row?.task_id ?? row?.session_id;
          return id === taskId;
        });
        if (match) return Response.json({ ...match, task_id: taskId });
      }
      return jsonError("Task was not found.", 404);
    }
  }

  return jsonError("Method or mobile API route not found.", 405);
}
