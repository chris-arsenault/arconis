import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type DiagnosticFields = Record<string, string | number | boolean>;
export type Severity = "info" | "warn" | "error";
export type LogSink = (line: string, timestamp: number) => void;
export type AuthMode = "api_key" | "oauth" | "iam" | "anonymous";

export type RequestLogContext = {
  requestId: string;
} & Partial<{
  sessionTag: string;
  surface: string;
  service_name: string;
}>;

export type AccessLogFields = {
  surface: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
} & Partial<{
  authMode: AuthMode;
  actorTag: string;
  clientTag: string;
  rpcMethod: string;
  tool: string;
  errorId: string;
}>;

/** Node's request context keeps asynchronous tool events attached to their HTTP request. */
export const requestLogContext = new AsyncLocalStorage<RequestLogContext>();

let serviceName = "arconis-relay";
let secondarySink: LogSink | null = null;

/** Sets the service_name emitted on every structured log record in this process. */
export function setLogService(name: string) {
  serviceName = name;
}

/** Attaches an optional secondary sink (such as the relay's CloudWatch Logs batcher). */
export function setLogSink(sink: LogSink | null) {
  secondarySink = sink;
}

/** Correlation without logging session credentials, account identities or client ids. */
export function diagnosticTag(value: unknown): string {
  return typeof value === "string" && value
    ? createHash("sha256").update(value).digest("hex").slice(0, 16)
    : "none";
}

export function httpLogLevel(status: number): Severity {
  if (status >= 500) return "error";
  if (status >= 400) return "warn";
  return "info";
}

const KNOWN_DELIVERY_ACTIONS = new Set(["stage", "publish", "operation"]);
const MAX_ROUTE_LENGTH = 128;

function normalizeDeliveryRoute(path: string): string | null {
  const delivery = /^\/api\/delivery\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  if (!delivery) return null;
  const action = delivery[2];
  if (!action) return "/api/delivery/:project";
  return KNOWN_DELIVERY_ACTIONS.has(action)
    ? `/api/delivery/:project/${action}`
    : "/api/delivery/:project/:action";
}

/** Strips query strings and high-cardinality or sensitive path identifiers for access logs. */
export function normalizeRoute(rawPath: string): string {
  const path = rawPath.split("?")[0] || "/";
  if (path.startsWith("/rooms/")) return "/rooms/:room";
  const workspace = /^\/api\/workspaces\/[^/]+(\/.*)?$/.exec(path);
  if (workspace) return `/api/workspaces/:id${workspace[1] ?? ""}`;
  const library = /^\/api\/library\/[^/]+(\/.*)?$/.exec(path);
  if (library) return `/api/library/:id${library[1] ?? ""}`;
  const delivery = normalizeDeliveryRoute(path);
  if (delivery) return delivery;
  return path.length > MAX_ROUTE_LENGTH ? `${path.slice(0, MAX_ROUTE_LENGTH)}...` : path;
}

type HeaderMap = Record<string, string | string[] | null | undefined>;

export function headerValue(headers: Headers | HeaderMap | null | undefined, name: string): string {
  if (!headers) return "";
  if (headers instanceof Headers) return headers.get(name) ?? "";
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target || !value) continue;
    return Array.isArray(value) ? (value[0] ?? "") : value;
  }
  return "";
}

export function authModeOf(headers: Headers | HeaderMap | null | undefined): AuthMode {
  if (headerValue(headers, "x-ahara-auth").toLowerCase() === "key") return "api_key";
  if (/^Bearer .+$/i.test(headerValue(headers, "authorization"))) return "oauth";
  return "anonymous";
}

/** Extracts safe MCP JSON-RPC method and tool name without ever logging tool arguments. */
export function mcpRpcSummary(raw: unknown): Partial<{ rpcMethod: string; tool: string }> {
  const parsed = parseJsonObject(raw);
  if (!parsed || typeof parsed.method !== "string") return {};
  const rpcMethod = parsed.method;
  if (rpcMethod !== "tools/call") return { rpcMethod };
  const params = parsed.params;
  if (typeof params === "object" && params !== null && "name" in params) {
    const { name } = params;
    if (typeof name === "string" && name) return { rpcMethod, tool: name };
  }
  return { rpcMethod };
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      const value = JSON.parse(raw) as unknown;
      return typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
}

function cleanFields(
  fields: Record<string, string | number | boolean | undefined>
): DiagnosticFields {
  const result: DiagnosticFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function emit(level: Severity, event: string, fields: DiagnosticFields) {
  const now = Date.now();
  let line = "";
  try {
    const store = requestLogContext.getStore();
    line = JSON.stringify({
      ...store,
      ...fields,
      timestamp: new Date(now).toISOString(),
      level,
      service_name: store?.service_name ?? serviceName,
      pid: process.pid,
      event,
    });
    console[level](line);
  } catch {
    // A failed log sink must not change a tool's outcome. Sink health belongs to the collector.
  }
  if (line && secondarySink) {
    try {
      secondarySink(line, now);
    } catch {
      // Secondary sink errors must never propagate to request handling.
    }
  }
}

/** Request/session metadata only: callers supply no credentials, room ids or canvas content. */
export function reportEvent(event: string, fields: DiagnosticFields, level: Severity = "info") {
  emit(level, event, fields);
}

/** Structured HTTP/RPC access record: info on 2xx/3xx, warn on 4xx, error on 5xx. */
export function reportAccess(fields: AccessLogFields) {
  const payload = cleanFields({
    surface: fields.surface,
    method: fields.method,
    route: fields.route,
    status: fields.status,
    durationMs: Math.round(fields.durationMs * 10) / 10,
    authMode: fields.authMode,
    actorTag: fields.actorTag,
    clientTag: fields.clientTag,
    rpcMethod: fields.rpcMethod,
    tool: fields.tool,
    errorId: fields.errorId,
  });
  emit(httpLogLevel(fields.status), "http_access", payload);
}

/** Correlates a safe client response with server diagnostics, without recording tool inputs. */
export function reportFailure(operation: string, error: unknown, fields: DiagnosticFields = {}) {
  const errorId = randomUUID();
  emit("error", "request_failed", {
    ...fields,
    operation,
    errorId,
    error: error instanceof Error ? error.name : "UnknownError",
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? (error.stack ?? "") : "",
  });
  return errorId;
}
