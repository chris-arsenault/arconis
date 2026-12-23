import { afterEach, expect, it, vi } from "vitest";
import {
  authModeOf,
  diagnosticTag,
  mcpRpcSummary,
  normalizeRoute,
  reportAccess,
  reportEvent,
  reportFailure,
  requestLogContext,
  setLogService,
  setLogSink,
} from "./errors";

afterEach(() => {
  setLogService("arconis-relay");
  setLogSink(null);
  vi.restoreAllMocks();
});

it("emits single-line structured records with time, severity and asynchronous request context", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  await requestLogContext.run({ requestId: "request-one", sessionTag: "session-tag" }, async () => {
    await Promise.resolve();
    reportEvent("tool_finished", { operation: "read", outcome: "succeeded", durationMs: 12 });
  });
  const line = String(info.mock.calls[0][0]);
  const record = JSON.parse(line) as Record<string, string | number>;
  expect(record).toMatchObject({
    service_name: "arconis-relay",
    event: "tool_finished",
    level: "info",
    requestId: "request-one",
    sessionTag: "session-tag",
    operation: "read",
    outcome: "succeeded",
    durationMs: 12,
    pid: process.pid,
  });
  expect(new Date(String(record.timestamp)).toISOString()).toBe(record.timestamp);
  expect(requestLogContext.getStore()).toBeUndefined();
  expect(line).not.toContain("\n");
});

it("keeps concurrent requests separate and escapes exception line breaks", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await Promise.all(
    ["first", "second"].map((requestId) =>
      requestLogContext.run({ requestId, sessionTag: requestId }, async () => {
        await new Promise((resolve) => setTimeout(resolve, requestId === "first" ? 10 : 0));
        reportFailure("read", new Error("failure\r\nforged record"));
      })
    )
  );
  const records = log.mock.calls.map(([line]) => {
    expect(String(line)).not.toMatch(/[\r\n]/);
    return JSON.parse(String(line)) as Record<string, string>;
  });
  expect(records.map((record) => record.requestId).sort((a, b) => a.localeCompare(b))).toEqual([
    "first",
    "second",
  ]);
  expect(records.every((record) => record.requestId === record.sessionTag)).toBe(true);
  expect(records.every((record) => record.level === "error" && record.errorId)).toBe(true);
});

it("does not fail a request when the log sink throws", () => {
  vi.spyOn(console, "info").mockImplementation(() => {
    throw new Error("Log sink unavailable");
  });
  vi.spyOn(console, "error").mockImplementation(() => {
    throw new Error("Log sink unavailable");
  });
  setLogSink(() => {
    throw new Error("Secondary sink unavailable");
  });
  expect(() => reportEvent("tool_started", { operation: "read" })).not.toThrow();
  expect(reportFailure("read", new Error("internal failure"))).toMatch(/^[a-f0-9-]{36}$/);
});

it("maps HTTP access statuses to severities, forwards to the secondary sink, and normalizes sensitive paths", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const shipped: string[] = [];
  setLogService("arconis-accounts");
  setLogSink((line) => shipped.push(line));

  reportAccess({
    surface: "accounts_api",
    method: "GET",
    route: normalizeRoute("/api/workspaces/1234-5678?secret=1"),
    status: 200,
    durationMs: 12.34,
    actorTag: diagnosticTag("user-1"),
  });
  reportAccess({
    surface: "delivery_mcp",
    method: "POST",
    route: "/delivery/mcp",
    status: 401,
    durationMs: 3.21,
    authMode: authModeOf({}),
  });
  reportAccess({
    surface: "accounts_api",
    method: "POST",
    route: normalizeRoute("/api/delivery/my-secret-project/operation"),
    status: 500,
    durationMs: 99.9,
    errorId: "err-1",
  });

  expect(JSON.parse(String(info.mock.calls[0][0]))).toMatchObject({
    service_name: "arconis-accounts",
    event: "http_access",
    level: "info",
    route: "/api/workspaces/:id",
    status: 200,
    durationMs: 12.3,
  });
  expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({
    event: "http_access",
    level: "warn",
    status: 401,
    authMode: "anonymous",
  });
  expect(JSON.parse(String(error.mock.calls[0][0]))).toMatchObject({
    event: "http_access",
    level: "error",
    route: "/api/delivery/:project/operation",
    status: 500,
    errorId: "err-1",
  });
  expect(shipped).toHaveLength(3);
  expect(normalizeRoute(`/rooms/${"a".repeat(48)}?fresh=1`)).toBe("/rooms/:room");
  expect(normalizeRoute("/api/library/abc-123")).toBe("/api/library/:id");
  expect(authModeOf({ "X-Ahara-Auth": "key", Authorization: "Bearer tok" })).toBe("api_key");
  expect(authModeOf({ Authorization: "Bearer tok" })).toBe("oauth");
  expect(
    mcpRpcSummary(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "open_room", arguments: { room: "secret-room-code" } },
      })
    )
  ).toEqual({ rpcMethod: "tools/call", tool: "open_room" });
});
