import { afterEach, expect, it, vi } from "vitest";
import { diagnosticTag } from "./errors";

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

it("logs MCP discovery and API-key proxy access under arconis-control", async () => {
  vi.stubEnv("SITE_ORIGIN", "https://arconis.ahara.io");
  vi.stubEnv("MCP_RESOURCE", "https://relay.example/mcp");
  vi.stubEnv("AUTH_ISSUER", "https://api.account.example");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { handler } = await import("./lambda");

  const discovery = await handler({
    path: "/.well-known/oauth-protected-resource/mcp",
    httpMethod: "GET",
  });
  expect(discovery.statusCode).toBe(200);

  const keyToken = fakeJwt({ sub: "user-api-key", key_id: "k-123" });
  const mcpBadMethod = await handler({
    path: "/mcp",
    httpMethod: "GET",
    headers: { authorization: `Bearer ${keyToken}`, "x-ahara-auth": "key" },
  });
  expect(mcpBadMethod.statusCode).toBe(405);

  expect(parseRecords(info.mock.calls)).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-control",
      event: "http_access",
      surface: "mcp_proxy",
      route: "/.well-known/oauth-protected-resource/mcp",
      status: 200,
    })
  );
  expect(parseRecords(warn.mock.calls)).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-control",
      event: "http_access",
      surface: "mcp_proxy",
      route: "/mcp",
      status: 405,
      authMode: "api_key",
      actorTag: diagnosticTag("user-api-key"),
      clientTag: diagnosticTag("key:k-123"),
    })
  );
  const output = [...info.mock.calls, ...warn.mock.calls].map(([line]) => String(line)).join("\n");
  expect(output).not.toContain(keyToken);
  expect(output).not.toContain("user-api-key");
});

it("logs feedback and control 4xx without leaking payloads or query params", async () => {
  vi.stubEnv("SITE_ORIGIN", "https://arconis.ahara.io");
  vi.stubEnv("MCP_RESOURCE", "https://relay.example/mcp");
  vi.stubEnv("AUTH_ISSUER", "https://api.account.example");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { handler } = await import("./lambda");

  const feedbackRefused = await handler({
    path: "/control/feedback",
    httpMethod: "POST",
    headers: { origin: "https://untrusted.example" },
    body: JSON.stringify({ note: "private feedback text" }),
  });
  expect(feedbackRefused.statusCode).toBe(403);

  const notFound = await handler({
    path: "/control/unknown?token=secret-query",
    httpMethod: "GET",
  });
  expect(notFound.statusCode).toBe(404);

  const records = parseRecords(warn.mock.calls);
  expect(records).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-control",
      event: "http_access",
      surface: "feedback_api",
      route: "/control/feedback",
      status: 403,
    })
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      service_name: "arconis-control",
      event: "http_access",
      surface: "control_api",
      route: "/control/unknown",
      status: 404,
    })
  );
  const output = warn.mock.calls.map(([line]) => String(line)).join("\n");
  expect(output).not.toContain("private feedback text");
  expect(output).not.toContain("secret-query");
});
