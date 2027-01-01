# NEXUS AI HUB

NEXUS exposes its existing Gemini integration and a separate authenticated HTTP API for Android automation through Google ARTEMIS. The ARTEMIS integration uses ordinary HTTPS requests; it does not add ARTEMIS tools to the MCP server.

## Android automation API

All routes require the existing NEXUS bearer token:

```http
Authorization: Bearer <NEXUS_MCP_TOKEN>
```

Configure these Worker secrets/variables:

- `ARTEMIS_BASE_URL`: the HTTPS URL of an ARTEMIS host protected by Cloudflare Access.
- `ARTEMIS_ACCESS_CLIENT_ID`: Cloudflare Access service-token client ID.
- `ARTEMIS_ACCESS_CLIENT_SECRET`: Cloudflare Access service-token secret.

The Worker sends the Access service-token headers to ARTEMIS. Do not expose the ARTEMIS daemon directly to the public internet: its current administration API does not provide built-in remote authentication. Put it behind Cloudflare Access (for example, using a Cloudflare Tunnel and a Service Auth policy). Keep the service-token secret only in Worker secrets.

### Routes

| Method | Route                           | Purpose                               |
| ------ | ------------------------------- | ------------------------------------- |
| GET    | `/api/mobile/status`            | Check ARTEMIS scheduler health        |
| GET    | `/api/mobile/readiness`         | Check ARTEMIS host and device readiness |
| GET    | `/api/mobile/devices`           | List connected Android devices        |
| POST   | `/api/mobile/tasks`             | Submit an automation task             |
| GET    | `/api/mobile/tasks/:task_id`    | Read task status/result               |
| POST   | `/api/mobile/tasks/:task_id/stop` | Request task cancellation             |

Submit a task:

```http
POST /api/mobile/tasks
Authorization: Bearer <NEXUS_MCP_TOKEN>
Content-Type: application/json

{
  "goal": "Open Settings and read the Wi-Fi status.",
  "profile": "pro",
  "device_serial": "optional-when-only-one-device-is-connected"
}
```

The default profile is `pro`, which requests final verification. If exactly one device is connected, NEXUS selects it automatically. If multiple devices are connected, the caller must provide `device_serial`; busy, offline, or unauthorized devices are rejected.

## Host requirements and current limitation

ARTEMIS is a host-side Python application (Python 3.12+, ADB and its toolchain) that controls a connected Android device. NEXUS on Cloudflare Workers cannot run ADB or host ARTEMIS itself. A separate reachable ARTEMIS host is required.

The ARTEMIS daemon API is not safe to expose directly. The supported deployment shape for this adapter is an HTTPS endpoint protected by Cloudflare Access Service Auth. The current ARTEMIS Python SDK is useful for a Python host, but this Worker adapter calls the documented HTTP endpoints directly and adds no Python or MCP dependency.
