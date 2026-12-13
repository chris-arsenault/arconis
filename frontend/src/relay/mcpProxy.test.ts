import { expect, it, vi } from "vitest";
import { McpProxy, type AlbRequest } from "./mcpProxy";
import { base, config, person, ROOM } from "./agentTestHarness";
import { MCP_RELAY_PATH, type TokenVerifier } from "../protocol/mcp";
import type { RelayStatus } from "../collaboration/serviceProtocol";
import { CallToolResultSchema, ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const rpcEnvelope = z.object({ result: z.unknown() });
const resultOf = (body: string) => rpcEnvelope.parse(JSON.parse(body)).result;
const callResult = (body: string) => CallToolResultSchema.parse(resultOf(body));
function toolText(body: string) {
  const first = callResult(body).content[0];
  if (first.type !== "text") throw new Error("Expected text content from MCP");
  return first.text;
}

const verify: TokenVerifier = (token) =>
  Promise.resolve(token === "alice" ? { user: "user-alice", clientId: "agents" } : null);

function event(method = "tools/call", params: object = {}): AlbRequest {
  return {
    path: "/mcp",
    httpMethod: "POST",
    headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
  };
}

it("keeps discovery and sign-in challenges available without a running relay", async () => {
  const upstream = vi.fn<typeof fetch>();
  const proxy = new McpProxy(config, verify, () => Promise.resolve("stopped"), upstream);
  const metadata = await proxy.handle({
    path: "/.well-known/oauth-protected-resource/mcp",
    httpMethod: "GET",
  });
  expect(JSON.parse(metadata!.body)).toMatchObject({
    resource: config.resource,
    authorization_servers: [config.issuer],
  });
  const unsigned = await proxy.handle({ ...event(), headers: {} });
  expect(unsigned!.statusCode).toBe(401);
  expect(unsigned!.headers["www-authenticate"]).toContain("oauth-protected-resource/mcp");
  expect(
    (await proxy.handle({ ...event(), headers: { authorization: "Bearer invalid" } }))!.statusCode
  ).toBe(401);
  expect(upstream).not.toHaveBeenCalled();
});

it("publishes the exact MCP URL and shared Ahara agent discovery issuer", async () => {
  vi.stubEnv("MCP_RESOURCE", "https://relay.example/mcp");
  vi.stubEnv("AUTH_ISSUER", "https://api.account.example");
  try {
    const { handler } = await import("./lambda");
    const discovery = await handler({
      path: "/.well-known/oauth-protected-resource/mcp",
      httpMethod: "GET",
    });
    expect(discovery.statusCode).toBe(200);
    expect(JSON.parse(discovery.body)).toMatchObject({
      resource: "https://relay.example/mcp",
      authorization_servers: ["https://api.account.example"],
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("starts through existing control and serves discovery while the relay boots", async () => {
  const upstream = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response("Unavailable", { status: 503 }))
  );
  const start = vi.fn(() => Promise.resolve("starting" as const));
  const proxy = new McpProxy(config, verify, () => Promise.resolve("stopped"), upstream, start);
  const initialize = await proxy.handle(event("initialize", { protocolVersion: "2025-11-25" }));
  expect(JSON.parse(initialize!.body)).toMatchObject({
    result: { protocolVersion: "2025-11-25", capabilities: { tools: {} } },
  });
  const listed = await proxy.handle(event("tools/list"));
  const tools = ListToolsResultSchema.parse(resultOf(listed!.body)).tools;
  expect(tools.map((tool) => tool.name)).toContain("export_document");
  const opened = await proxy.handle(
    event("tools/call", { name: "open_room", arguments: { room: ROOM } })
  );
  expect(toolText(opened!.body)).toContain("starting automatically");
  expect(start).toHaveBeenCalledTimes(3);
  expect(upstream).toHaveBeenCalledTimes(3);
});

it("does not activate through unauthenticated, budget-limited or ambiguous requests", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const start = vi.fn(() => Promise.resolve("starting" as const));
  const unavailable: typeof fetch = () =>
    Promise.resolve(new Response("Unavailable", { status: 503 }));
  const proxy = new McpProxy(config, verify, () => Promise.resolve("limit"), unavailable, start);
  expect((await proxy.handle({ ...event(), headers: {} }))!.statusCode).toBe(401);
  expect(toolText((await proxy.handle(event()))!.body)).toContain("monthly spending limit");
  const lost: typeof fetch = () => Promise.reject(new Error("Lost response"));
  const ambiguous = new McpProxy(config, verify, () => Promise.resolve("stopped"), lost, start);
  expect(toolText((await ambiguous.handle(event()))!.body)).toContain("unverified");
  expect(start).not.toHaveBeenCalled();
});

it.each<RelayStatus>(["stopped", "starting", "stopping", "running", "limit"])(
  "explains %s availability through MCP instead of an ALB error page",
  async (state) => {
    const status = vi.fn(() => Promise.resolve(state));
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response("<html>503 Service Unavailable</html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        })
      )
    );
    const proxy = new McpProxy(config, verify, status, upstream);
    const result = await proxy.handle(
      event("tools/call", { name: "open_room", arguments: { room: ROOM } })
    );
    expect(result!.statusCode).toBe(200);
    const body: unknown = JSON.parse(result!.body);
    expect(body).toMatchObject({ jsonrpc: "2.0", id: 7, result: { isError: true } });
    expect(toolText(result!.body)).toMatch(/Arconis relay/);
    expect(toolText(result!.body)).not.toContain("<html>");
    if (state === "limit") expect(toolText(result!.body)).toContain("monthly spending limit");
    else if (state !== "running") expect(toolText(result!.body)).toContain(state);
    const initialized = await proxy.handle(event("initialize"));
    expect(initialized!.statusCode).toBe(503);
    expect(JSON.parse(initialized!.body)).toMatchObject({ id: 7, error: { code: -32000 } });
    expect(initialized!.headers["retry-after"]).toBe("10");
  }
);

it("forwards actual discovery, explicit room sessions and writes without changing the bearer or body", async () => {
  const alice = await person();
  const upstream = vi.fn<typeof fetch>((url, init) => {
    expect(url).toEqual(new URL("https://relay.example/mcp/relay"));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer alice");
    return fetch(new URL(MCP_RELAY_PATH, base), init);
  });
  const status = vi.fn(() => Promise.resolve("running" as const));
  const proxy = new McpProxy(config, verify, status, upstream);
  const listed = await proxy.handle(event("tools/list"));
  const tools = ListToolsResultSchema.parse(resultOf(listed!.body)).tools;
  expect(tools.some((tool) => tool.name === "write")).toBe(true);
  const opened = await proxy.handle(
    event("tools/call", { name: "open_room", arguments: { room: ROOM } })
  );
  const { session_id } = z
    .object({ session_id: z.string() })
    .parse(callResult(opened!.body).structuredContent);
  const write = event("tools/call", {
    name: "write",
    arguments: { session_id, statements: 'node n "Through proxy" at 0,0' },
  });
  write.isBase64Encoded = true;
  write.body = Buffer.from(write.body!).toString("base64");
  const written = await proxy.handle(write);
  expect(callResult(written!.body).isError).toBe(false);
  await expect.poll(() => alice.document.get("n")?.name).toBe("Through proxy");
  expect(status).not.toHaveBeenCalled();
  expect(upstream).toHaveBeenCalledTimes(3);
});

it("passes the API key marker to the relay so its key rule checks the swapped token", async () => {
  const upstream = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response('{"jsonrpc":"2.0","id":7,"result":{}}', {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    )
  );
  const keyed = event("tools/list");
  keyed.headers = { ...keyed.headers, "x-ahara-auth": "key" };
  const proxy = new McpProxy(config, verify, () => Promise.resolve("running"), upstream);
  expect((await proxy.handle(keyed))!.statusCode).toBe(200);
  expect(new Headers(upstream.mock.calls[0][1]?.headers).get("x-ahara-auth")).toBe("key");

  await proxy.handle(event("tools/list"));
  expect(new Headers(upstream.mock.calls[1][1]?.headers).has("x-ahara-auth")).toBe(false);
});

it("preserves upstream authentication and verifier errors without calling them stopped relays", async () => {
  const status = vi.fn(() => Promise.resolve("stopped" as const));
  for (const code of [401, 429, 503]) {
    const upstream: typeof fetch = () =>
      Promise.resolve(
        new Response('{"error":"upstream explanation"}', {
          status: code,
          headers: { "content-type": "application/json", "retry-after": "12" },
        })
      );
    const response = await new McpProxy(config, verify, status, upstream).handle(event());
    expect(response!.statusCode).toBe(code);
    expect(response!.body).toBe('{"error":"upstream explanation"}');
    expect(response!.headers["retry-after"]).toBe("12");
  }
  expect(status).not.toHaveBeenCalled();
});

it("never retries writes after a lost response and reports their outcome as unverified", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const upstream = vi.fn<typeof fetch>(() => Promise.reject(new Error("Connection lost")));
  const result = await new McpProxy(
    config,
    verify,
    () => Promise.resolve("running"),
    upstream
  ).handle(event());
  expect(toolText(result!.body)).toContain("outcome of any edit is unverified");
  expect(upstream).toHaveBeenCalledTimes(1);
});

it("distinguishes a verifier outage and a status outage, and rejects malformed requests", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const upstream = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response("Unavailable", { status: 503 }))
  );
  const outage = () => Promise.reject(new Error("Service unavailable"));
  const auth = await new McpProxy(
    config,
    outage,
    () => Promise.resolve("running"),
    upstream
  ).handle(event());
  expect(auth!.statusCode).toBe(503);
  expect(auth!.headers).not.toHaveProperty("www-authenticate");
  expect(upstream).not.toHaveBeenCalled();
  const proxy = new McpProxy(config, verify, outage, upstream);
  const unavailable = await proxy.handle(event());
  expect(toolText(unavailable!.body)).toContain("status could not be checked");
  expect((await proxy.handle({ ...event(), body: "invalid" }))!.statusCode).toBe(400);
  expect((await proxy.handle({ ...event(), body: "null" }))!.statusCode).toBe(400);
  expect((await proxy.handle({ ...event(), httpMethod: "GET" }))!.statusCode).toBe(405);
  expect(await proxy.handle({ ...event(), path: "/control/status" })).toBeNull();
});
