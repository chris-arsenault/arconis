import { afterEach, expect, it, vi } from "vitest";
import { diagnosticTag } from "../relay/errors";

function fakeJwt(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `eyJhbGciOiJSUzI1NiJ9.${payload}.sig`;
}

function parseRecords(calls: unknown[][]) {
  return calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("logs Delivery discovery and API 401/404 without leaking tokens or IDs", async () => {
  vi.stubEnv("AUTH_RESOURCE", "https://relay.example");
  vi.stubEnv("AUTH_ISSUER", "https://cognito.example/pool");
  vi.stubEnv("MCP_RESOURCE", "https://relay.example/delivery/mcp");
  vi.stubEnv("MCP_OAUTH_ISSUER", "https://api.account.example");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { handler } = await import("./lambda");

  const cli = await handler({ path: "/delivery/cli", httpMethod: "GET" });
  expect("statusCode" in cli && cli.statusCode).toBe(200);

  const token = fakeJwt({ sub: "user-42", client_id: "cli-client" });
  const missing = await handler({
    path: "/unknown",
    httpMethod: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect("statusCode" in missing && missing.statusCode).toBe(404);

  const unauth = await handler({
    path: "/api/workspaces/550e8400-e29b-41d4-a716-446655440000",
    httpMethod: "GET",
  });
  expect("statusCode" in unauth && unauth.statusCode).toBe(401);

  expect(parseRecords(info.mock.calls)).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-accounts",
      event: "http_access",
      surface: "delivery_api",
      route: "/delivery/cli",
      status: 200,
    })
  );
  expect(parseRecords(warn.mock.calls)).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-accounts",
      event: "http_access",
      surface: "accounts_api",
      route: "/unknown",
      status: 404,
      authMode: "oauth",
      actorTag: diagnosticTag("user-42"),
      clientTag: diagnosticTag("cli-client"),
    })
  );
  expect(parseRecords(warn.mock.calls)).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-accounts",
      event: "http_access",
      surface: "accounts_api",
      route: "/api/workspaces/:id",
      status: 401,
      authMode: "anonymous",
    })
  );

  const output = [...info.mock.calls, ...warn.mock.calls].map(([line]) => String(line)).join("\n");
  expect(output).not.toContain(token);
  expect(output).not.toContain("user-42");
  expect(output).not.toContain("550e8400-e29b-41d4-a716-446655440000");
});

it("logs Delivery MCP tool names without arguments and IAM workspace invocations", async () => {
  vi.stubEnv("AUTH_RESOURCE", "https://relay.example");
  vi.stubEnv("AUTH_ISSUER", "https://cognito.example/pool");
  vi.stubEnv("MCP_RESOURCE", "https://relay.example/delivery/mcp");
  vi.stubEnv("MCP_OAUTH_ISSUER", "https://api.account.example");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { handler } = await import("./lambda");

  const unauthMcp = await handler({
    path: "/delivery/mcp",
    httpMethod: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_projects", arguments: { secret: "never-log-me" } },
    }),
  });
  expect("statusCode" in unauthMcp && unauthMcp.statusCode).toBe(401);

  const invalid = await handler({
    arconisWorkspace: true,
    user: "user-99",
    method: "GET",
    path: "workspaces/not-a-uuid",
    body: null,
  });
  expect("status" in invalid && invalid.status).toBe(400);

  const records = parseRecords(warn.mock.calls);
  expect(records).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-accounts",
      event: "http_access",
      surface: "delivery_mcp",
      route: "/delivery/mcp",
      status: 401,
      rpcMethod: "tools/call",
      tool: "list_projects",
    })
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-accounts",
      event: "http_access",
      surface: "workspace_invoke",
      method: "GET",
      route: "/api/workspaces/:id",
      status: 400,
      authMode: "iam",
      actorTag: diagnosticTag("user-99"),
    })
  );
  expect(warn.mock.calls.map(([line]) => String(line)).join("\n")).not.toContain("never-log-me");
});
